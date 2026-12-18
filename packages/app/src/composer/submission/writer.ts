import type { MessageSubmissionWriter } from "@/composer/actions";
import { isPulseAndroid } from "@/constants/build-profile";
import { queryClient } from "@/data/query-client";
import { APP_SETTINGS_QUERY_KEY, type AppSettings } from "@/hooks/use-settings/storage";
import { recordSubmission } from "@/push-notifications/pulse-tasks";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import {
  appendSubmittedUserMessage,
  removeSubmittedUserMessage,
  type ProviderSwitchItem,
  type UserMessageItem,
} from "@/types/stream";

function appendUntrackedSubmission(
  serverId: string,
  agentId: string,
  message: UserMessageItem,
  options?: { providerSwitch?: ProviderSwitchItem },
) {
  const session = useSessionStore.getState().sessions[serverId];
  if (!session) return;
  const tail = session.agentStreamTail.get(agentId) ?? [];
  const head = session.agentStreamHead.get(agentId) ?? [];
  useSessionStore.getState().setAgentStreamState(
    serverId,
    agentId,
    appendSubmittedUserMessage({
      tail,
      head,
      message,
      providerSwitch: options?.providerSwitch,
    }),
  );
}

function removeUntrackedSubmission(
  serverId: string,
  agentId: string,
  clientMessageId: string,
): void {
  const session = useSessionStore.getState().sessions[serverId];
  if (!session) return;
  const tail = session.agentStreamTail.get(agentId) ?? [];
  const head = session.agentStreamHead.get(agentId) ?? [];
  useSessionStore
    .getState()
    .setAgentStreamState(
      serverId,
      agentId,
      removeSubmittedUserMessage({ tail, head, clientMessageId }),
    );
}

function createUntrackedMessageSubmissionWriter(serverId: string): MessageSubmissionWriter {
  return {
    begin: (agentId, message, options) =>
      appendUntrackedSubmission(serverId, agentId, message, options),
    accept: () => undefined,
    reject: (agentId, clientMessageId) => {
      removeUntrackedSubmission(serverId, agentId, clientMessageId);
      return "rejected";
    },
  };
}

function pulseWriter(serverId: string) {
  const host =
    isPulseAndroid &&
    getHostRuntimeStore()
      .getHosts()
      .find((item) => item.serverId === serverId);
  return (agentId: string, id: string | undefined, rejected = false) => {
    if (!host) return;
    const settings = queryClient.getQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY);
    if (
      !rejected &&
      (settings?.pulseTaskAlerts === false || settings?.notifications.enabled === false)
    )
      return;
    void recordSubmission(host, agentId, id, rejected).catch(() => undefined);
  };
}

export function createMessageSubmissionWriter(serverId: string): MessageSubmissionWriter {
  const supportsTrackedMessageSubmissions =
    useSessionStore.getState().sessions[serverId]?.serverInfo?.features
      ?.canonicalSubmittedPrompts === true;
  if (!supportsTrackedMessageSubmissions) {
    // COMPAT(canonicalSubmittedPrompts): added in v0.2.6; remove the gate after 2027-01-31 once daemon floor >= v0.2.6.
    return createUntrackedMessageSubmissionWriter(serverId);
  }
  const track = pulseWriter(serverId);
  return {
    begin: (agentId, message, options) => {
      useSessionStore.getState().beginAgentMessageSubmission(serverId, agentId, message, options);
      track(agentId, message.clientMessageId);
    },
    accept: (agentId, clientMessageId) =>
      useSessionStore.getState().acceptAgentMessageSubmission(serverId, agentId, clientMessageId),
    reject: (agentId, clientMessageId) => {
      const result = useSessionStore
        .getState()
        .rejectAgentMessageSubmission(serverId, agentId, clientMessageId);
      if (result === "rejected") track(agentId, clientMessageId, true);
      return result;
    },
  };
}

export function handoffCreatedAgentMessageSubmission(
  serverId: string,
  agentId: string,
  message: UserMessageItem,
): boolean {
  if (
    useSessionStore.getState().sessions[serverId]?.serverInfo?.features?.canonicalSubmittedPrompts
  )
    pulseWriter(serverId)(agentId, message.clientMessageId);
  return useSessionStore.getState().handoffCreatedAgentUserMessage(serverId, agentId, message);
}

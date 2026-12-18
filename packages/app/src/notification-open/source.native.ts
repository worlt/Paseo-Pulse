import * as Notifications from "expo-notifications";
import { isPulseAndroid } from "@/constants/build-profile";
import { pulseChannel } from "@/push-notifications/pulse";
import type { NotificationOpenSource, NotificationTap } from "./source";

function isLocalTask(request: Notifications.NotificationRequest) {
  const trigger = request.trigger;
  return (
    trigger &&
    typeof trigger === "object" &&
    "channelId" in trigger &&
    trigger.channelId === pulseChannel &&
    !("type" in trigger)
  );
}

function toTap(response: Notifications.NotificationResponse): NotificationTap {
  if (isPulseAndroid) {
    const request = response.notification.request;
    const local =
      response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER && isLocalTask(request);
    return { id: local ? request.identifier : "", data: undefined };
  }
  return {
    id: response.notification.request.identifier,
    data: response.notification.request.content.data,
  };
}

export function createNotificationOpenSource(): NotificationOpenSource {
  Notifications.setNotificationHandler({
    handleNotification: async ({ request }) => ({
      shouldShowAlert: false,
      shouldShowBanner: isPulseAndroid && Boolean(isLocalTask(request)),
      shouldShowList: !isPulseAndroid || Boolean(isLocalTask(request)),
      shouldPlaySound: isPulseAndroid && Boolean(isLocalTask(request)),
      shouldSetBadge: false,
    }),
  });
  return {
    subscribe(onTap) {
      const subscription = Notifications.addNotificationResponseReceivedListener((response) =>
        onTap(toTap(response)),
      );
      return () => subscription.remove();
    },
    async takeLaunchTap() {
      const response = await Notifications.getLastNotificationResponseAsync();
      return response ? toTap(response) : null;
    },
    acknowledge() {
      Notifications.clearLastNotificationResponse();
    },
  };
}

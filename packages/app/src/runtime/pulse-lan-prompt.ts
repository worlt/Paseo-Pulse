import { Alert } from "react-native";
export function askPulseLan(endpoint: string, chinese: boolean) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      chinese ? "允许局域网明文连接？" : "Allow an unencrypted LAN connection?",
      endpoint +
        (chinese
          ? "\n仅在信任这台电脑和当前网络时继续。密码、聊天和文件可能被旁人读取。允许本次运行期间在同一网络重连和读取文件。建议优先使用 TLS。"
          : "\nOnly continue on a trusted network. Others may read passwords, chats and files. Allows reconnects and file reads on this network until the app exits. Prefer TLS."),
      [
        { text: chinese ? "取消" : "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: chinese ? "允许连接" : "Allow", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

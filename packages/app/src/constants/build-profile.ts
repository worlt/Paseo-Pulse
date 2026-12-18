import Constants from "expo-constants";
import { Platform } from "react-native";

export const isPulseAndroid =
  Platform.OS === "android" && Constants.expoConfig?.extra?.pulse === true;

export const isPulseBuild = Constants.expoConfig?.extra?.pulse === true;

/** F-Droid build without proprietary camera or notification dependencies. */
export const isFdroidBuild = Constants.expoConfig?.extra?.fdroidBuild === true;

/** Production-like Android build with local profiling enabled. */
export const isProfileBuild = Constants.expoConfig?.extra?.profileBuild === true;

# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Preserve Flick native JS bridge for runtime Firebase detection
-keepclassmembers class com.faratech.flick.MainActivity$FlickAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface

# Preserve Capacitor plugin annotations & reflection classes
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep @com.getcapacitor.NativePlugin class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}

# Preserve optional Firebase reflection check gracefully
-dontwarn com.google.firebase.**

# Preserve OneSignal SDK v5 and Flick native OneSignal wrapper
-keep class com.onesignal.** { *; }
-dontwarn com.onesignal.**
-keep class com.faratech.flick.FlickApplication { *; }
-keep class com.faratech.flick.FlickOneSignalManager { *; }

# Preserve line numbers for readable crash reports
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

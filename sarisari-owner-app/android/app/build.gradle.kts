plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing. The GitHub "Android Apps" workflow passes the store's
// release key in these environment variables (from GitHub secrets). Without
// them, for example a release build on your own computer, the build falls back
// to this computer's debug key, and phones that have the GitHub version
// installed will not accept it as an update.
val releaseKeystore: String? = System.getenv("SARISARI_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }

android {
    sourceSets.getByName("main").java.srcDir("../../../android-terminal")
    namespace = "com.sarisaripro.sarisari_owner"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.sarisaripro.sarisari_owner"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("SARISARI_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SARISARI_KEY_ALIAS")
                keyPassword = System.getenv("SARISARI_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (releaseKeystore != null) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}


dependencies {
    implementation("com.sunmi:printerlibrary:1.0.24")
}

import java.util.Properties
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.dsh.android"
    compileSdk = 35

    defaultConfig {
        // EXACTLY 15 characters — hard constraint if Termux-prefix ELF repatching is used later.
        applicationId = "com.dsh.android"
        minSdk = 26
        // targetSdk 28 is load-bearing: with 29+ the app may not execve() its own files (node/bash die).
        targetSdk = 28
        versionCode = 1
        versionName = "0.1.0-skeleton"
        ndk { abiFilters += "arm64-v8a" }
    }

    // Release signing when android-shell/keystore.properties exists (gitignored
    // secret); without it, assembleRelease falls back to the debug key so CI and
    // sideload smoke tests never hard-fail. Real distribution: real keystore.
    val keystorePropsFile = rootProject.file("keystore.properties")
    val releaseSigning = if (keystorePropsFile.isFile) {
        val p = Properties().apply {
            keystorePropsFile.inputStream().use { load(it) }
        }
        val storeFile = rootProject.file(p.getProperty("STORE_FILE"))
        if (storeFile.isFile) signingConfigs.create("release") {
            storeFile(storeFile)
            storePassword(p.getProperty("STORE_PASSWORD"))
            keyAlias(p.getProperty("KEY_ALIAS"))
            keyPassword(p.getProperty("KEY_PASSWORD"))
        } else null
    } else null

    buildTypes {
        release {
            isMinifyEnabled = false // keep crash stacks readable until M4
            // releaseSigning is null without keystore.properties -> AGP falls
            // back to the debug key (CI/smoke never hard-fail).
            if (releaseSigning != null) signingConfig = releaseSigning
        }
    }
    // Engine assets ship pre-compressed (.tar.gz inside the APK): storing them
    // raw avoids a 1.2 GB in-memory deflate in compressDebugAssets (OOM'd the
    // build, device-user requirement: bundle assets, never skimp).
    androidResources {
        noCompress += "gz"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    lint {
        // targetSdk 28 is a HARD CONSTRAINT (API>=29 forbids execve of app-private
        // files - node/dpkg die). Play is not a distribution channel (sideload
        // only), so lintVital's targetSdk complaint must not block releases.
        checkReleaseBuilds = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    // gecko flavor (M2+): implementation("org.mozilla.geckoview")
}
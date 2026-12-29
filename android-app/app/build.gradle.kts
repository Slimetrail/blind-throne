plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.slimetrail.blindthrone"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.slimetrail.blindthrone"
        minSdk = 24
        targetSdk = 36
        versionCode = 16
        versionName = "3.0.1"
    }

    buildFeatures {
        buildConfig = true
    }

    flavorDimensions += "channel"
    productFlavors {
        create("store") {
            dimension = "channel"
            buildConfigField("boolean", "ADAPTIVE_LEARNING", "false")
            buildConfigField("boolean", "ONLINE_UNLOCK_FREE", "false")
        }
        create("internal") {
            dimension = "channel"
            buildConfigField("boolean", "ADAPTIVE_LEARNING", "true")
            buildConfigField("boolean", "ONLINE_UNLOCK_FREE", "true")
        }
    }

    signingConfigs {
        create("release") {
            val passFile = file("/workspace/play-prep/keys/blind-throne-upload.pass")
            val pass = passFile.readText().trim()
            storeFile = file("/workspace/play-prep/keys/blind-throne-upload.jks")
            storePassword = pass
            keyAlias = "upload"
            keyPassword = pass
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            isCrunchPngs = false
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    androidResources {
        noCompress += listOf("mp3", "mp4", "ogg", "wav", "webp")
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.android.billingclient:billing-ktx:7.1.1")
}

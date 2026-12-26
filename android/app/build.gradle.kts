plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "ec.gpsecuador.mobile"
    compileSdk = 36
    defaultConfig {
        applicationId = "ec.gpsecuador.mobile"
        minSdk = 26
        targetSdk = 36
        versionCode = 14
        versionName = "0.3.0"
        val firebaseValues = mapOf("google_app_id" to "GPS_FIREBASE_APP_ID", "gcm_defaultSenderId" to "GPS_FIREBASE_SENDER_ID", "google_api_key" to "GPS_FIREBASE_API_KEY", "project_id" to "GPS_FIREBASE_PROJECT_ID")
        if (firebaseValues.values.all { !System.getenv(it).isNullOrBlank() }) {
            firebaseValues.forEach { (resource, variable) -> resValue("string", resource, System.getenv(variable)) }
        }
    }
    val signingFile = System.getenv("GPS_UPLOAD_KEYSTORE_PATH")
    signingConfigs {
        create("playUpload") {
            if (!signingFile.isNullOrBlank()) {
                storeFile = file(signingFile)
                storePassword = System.getenv("GPS_UPLOAD_STORE_PASSWORD")
                keyAlias = System.getenv("GPS_UPLOAD_KEY_ALIAS") ?: "gps-ecuador-upload"
                keyPassword = System.getenv("GPS_UPLOAD_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        getByName("release") {
            if (!signingFile.isNullOrBlank()) {
                signingConfig = signingConfigs.getByName("playUpload")
            }
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}


dependencies {
    testImplementation("junit:junit:4.13.2")
    implementation(platform("com.google.firebase:firebase-bom:35.3.0"))
    implementation("com.google.firebase:firebase-messaging")
    implementation("com.android.billingclient:billing:8.3.0")
}

// Kotlin 2.3: keep bytecode aligned with Java 17.
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

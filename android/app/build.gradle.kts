plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.ozgurceizle.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ozgurceizle.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 20300
        versionName = "2.3.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/*.kotlin_module"
            )
        }
    }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}

tasks.register<Sync>("syncWebAssets") {
    from(rootProject.file("../dist"))
    into(file("src/main/assets/www"))
    exclude("assets/aistudio/**")
}

tasks.named("preBuild") {
    dependsOn("syncWebAssets")
}

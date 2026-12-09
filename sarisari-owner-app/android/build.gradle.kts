allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}
// Some Flutter packages compile their Java code for an older Java than their
// Kotlin code, which Kotlin 2.4 refuses. Make each package's Kotlin target
// match its own Java target.
subprojects {
    plugins.withId("org.jetbrains.kotlin.android") {
        tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
            val android = project.extensions.getByName("android") as com.android.build.gradle.BaseExtension
            val javaTarget = android.compileOptions.targetCompatibility.toString()
            compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.fromTarget(javaTarget))
        }
    }
}
// Older Flutter packages (for example fluttertoast) build against an older
// Android API than the libraries they now pull in require. Build them
// against the same Android API as the app.
subprojects {
    afterEvaluate {
        if (plugins.hasPlugin("com.android.library")) {
            val android = extensions.getByName("android") as com.android.build.gradle.BaseExtension
            if ((android.compileSdkVersion?.removePrefix("android-")?.toIntOrNull() ?: 0) < 36) {
                android.compileSdkVersion(36)
            }
        }
    }
}
subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}

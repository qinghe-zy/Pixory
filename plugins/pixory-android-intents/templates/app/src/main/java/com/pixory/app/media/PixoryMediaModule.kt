package com.pixory.app.media

import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.WallpaperManager
import android.Manifest
import android.content.Context
import android.content.ComponentCallbacks2
import android.content.ContentResolver
import android.content.ContentValues
import android.content.ContentUris
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.graphics.ColorSpace
import android.media.MediaMetadataRetriever
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.provider.MediaStore
import android.provider.Settings
import android.speech.RecognizerIntent
import android.speech.RecognitionListener
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.webkit.MimeTypeMap
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.modules.core.DeviceEventManagerModule
import androidx.core.content.ContextCompat
import android.content.pm.PackageManager
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import com.pixory.app.diary.DiaryAlarmReceiver
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.fragment.app.FragmentActivity
import com.pixory.app.MainActivity
import java.security.KeyStore
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.Executors
import java.util.zip.ZipFile

private const val MEMORY_PRESSURE_RUNNING_LOW_LEVEL = 10
private const val MEMORY_PRESSURE_COMPLETE_LEVEL = 80

class PixoryMediaModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext), LifecycleEventListener, ComponentCallbacks2 {
  init {
    latestInstance = this
    reactContext.addLifecycleEventListener(this)
    reactContext.registerComponentCallbacks(this)
  }

  override fun getName(): String = "PixoryMediaModule"

  private val ioExecutor = Executors.newFixedThreadPool(2)
  private var activeMediaRecorder: MediaRecorder? = null
  private var activeRecordingFile: File? = null
  private var activeRecordingStartTime: Long = 0L
  private var speechRecognitionPromise: Promise? = null
  private var mediaDeletePromise: Promise? = null
  private var smartMediaDeletePromise: Promise? = null
  private var smartMediaDeleteRequestedCount: Int = 0
  private var smartMediaDeleteAlreadyDeletedCount: Int = 0
  private var smartMediaDeleteTotalItems: Int = 0
  private var directSpeechRecognizer: SpeechRecognizer? = null
  private var directSpeechListening = false
  private var directSpeechOnDevice = false
  private var directSpeechCancelling = false
  private val speechActivityListener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode == MEDIA_DELETE_REQUEST_CODE) {
        val promise = mediaDeletePromise ?: return
        mediaDeletePromise = null
        promise.resolve(resultCode == Activity.RESULT_OK)
        return
      }
      if (requestCode != SPEECH_RECOGNITION_REQUEST_CODE) {
        if (requestCode == SMART_MEDIA_DELETE_REQUEST_CODE) {
          val smartPromise = smartMediaDeletePromise ?: return
          val requested = smartMediaDeleteRequestedCount
          val alreadyDeleted = smartMediaDeleteAlreadyDeletedCount
          val total = smartMediaDeleteTotalItems
          smartMediaDeletePromise = null
          smartMediaDeleteRequestedCount = 0
          smartMediaDeleteAlreadyDeletedCount = 0
          smartMediaDeleteTotalItems = 0
          val deletedCount = alreadyDeleted + (if (resultCode == Activity.RESULT_OK) requested else 0)
          val result = Arguments.createMap().apply {
            putInt("deletedCount", deletedCount)
            putInt("failedCount", (total - deletedCount).coerceAtLeast(0))
            putString("mode", if (resultCode == Activity.RESULT_OK) "confirmation" else "cancelled")
          }
          smartPromise.resolve(result)
        }
        return
      }
      val promise = speechRecognitionPromise ?: return
      speechRecognitionPromise = null
      if (resultCode != Activity.RESULT_OK) {
        promise.reject("PIXORY_SPEECH_CANCELLED", "语音识别已取消。")
        return
      }
      val matches = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS).orEmpty()
      val text = matches.firstOrNull()?.trim().orEmpty()
      if (text.isEmpty()) {
        promise.reject("PIXORY_SPEECH_EMPTY", "没有识别到语音内容。")
        return
      }
      val result = Arguments.createMap()
      result.putString("text", text)
      promise.resolve(result)
    }
  }

  init {
    reactContext.addActivityEventListener(speechActivityListener)
  }

  @ReactMethod
  fun recognizeSpeech(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("PIXORY_SPEECH_NO_ACTIVITY", "当前无法打开语音识别。")
      return
    }
    if (!SpeechRecognizer.isRecognitionAvailable(reactContext)) {
      promise.reject("PIXORY_SPEECH_UNAVAILABLE", "当前设备不支持语音识别。")
      return
    }
    if (speechRecognitionPromise != null) {
      promise.reject("PIXORY_SPEECH_BUSY", "语音识别正在进行中。")
      return
    }
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault())
      putExtra(RecognizerIntent.EXTRA_PROMPT, "请说出要发送给 AI 的内容")
    }
    speechRecognitionPromise = promise
    try {
      activity.startActivityForResult(intent, SPEECH_RECOGNITION_REQUEST_CODE)
    } catch (error: Exception) {
      speechRecognitionPromise = null
      promise.reject("PIXORY_SPEECH_FAILED", error.message ?: "语音识别启动失败。")
    }
  }

  @ReactMethod
  fun getSpeechRecognitionCapabilities(promise: Promise) {
    val available = SpeechRecognizer.isRecognitionAvailable(reactContext)
    val onDevice = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
      SpeechRecognizer.isOnDeviceRecognitionAvailable(reactContext)
    promise.resolve(Arguments.createMap().apply {
      putBoolean("available", available)
      putBoolean("onDeviceAvailable", onDevice)
      putString("mode", if (onDevice) "on_device" else if (available) "system" else "unavailable")
    })
  }

  @ReactMethod
  fun startSpeechRecognition(promise: Promise) {
    if (reactContext.currentActivity == null) {
      promise.reject("PIXORY_SPEECH_NO_ACTIVITY", "当前页面无法启动语音识别。")
      return
    }
    if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      promise.reject("PIXORY_SPEECH_PERMISSION_DENIED", "需要麦克风权限才能进行语音输入。")
      return
    }
    if (!SpeechRecognizer.isRecognitionAvailable(reactContext)) {
      promise.reject("PIXORY_SPEECH_UNAVAILABLE", "当前设备没有可用的系统语音识别服务。")
      return
    }
    if (directSpeechListening || directSpeechRecognizer != null) {
      promise.reject("PIXORY_SPEECH_BUSY", "语音识别正在进行中。")
      return
    }
    reactContext.runOnUiQueueThread {
      try {
        directSpeechOnDevice = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          SpeechRecognizer.isOnDeviceRecognitionAvailable(reactContext)
        directSpeechCancelling = false
        directSpeechRecognizer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && directSpeechOnDevice) {
          SpeechRecognizer.createOnDeviceSpeechRecognizer(reactContext)
        } else {
          SpeechRecognizer.createSpeechRecognizer(reactContext)
        }
        directSpeechListening = true
        directSpeechRecognizer?.setRecognitionListener(directSpeechListener)
        directSpeechRecognizer?.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
          putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
          putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
          putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
          putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
          putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
        })
        promise.resolve(Arguments.createMap().apply { putBoolean("onDevice", directSpeechOnDevice) })
      } catch (error: Exception) {
        destroyDirectSpeechRecognizer()
        promise.reject("PIXORY_SPEECH_FAILED", error.message ?: "语音识别启动失败。", error)
      }
    }
  }

  @ReactMethod
  fun stopSpeechRecognition(promise: Promise) {
    reactContext.runOnUiQueueThread {
      val recognizer = directSpeechRecognizer
      if (recognizer == null || !directSpeechListening) {
        promise.resolve(false)
      } else {
        recognizer.stopListening()
        promise.resolve(true)
      }
    }
  }

  @ReactMethod
  fun cancelSpeechRecognition(promise: Promise) {
    reactContext.runOnUiQueueThread {
      val hadSession = directSpeechRecognizer != null
      cancelDirectSpeechRecognizer(true)
      promise.resolve(hadSession)
    }
  }

  private val directSpeechListener = object : RecognitionListener {
    override fun onReadyForSpeech(params: Bundle?) = emitSpeechEvent("ready")
    override fun onBeginningOfSpeech() = Unit
    override fun onRmsChanged(rmsdB: Float) = Unit
    override fun onBufferReceived(buffer: ByteArray?) = Unit
    override fun onEndOfSpeech() = emitSpeechEvent("end")
    override fun onPartialResults(results: Bundle?) {
      val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
      if (text.isNotEmpty()) emitSpeechEvent("partial", text = text)
    }
    override fun onResults(results: Bundle?) {
      if (directSpeechCancelling) return
      val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
      if (text.isEmpty()) {
        emitSpeechEvent("error", code = "no_speech", message = "没有识别到语音内容。")
      } else {
        emitSpeechEvent("result", text = text)
      }
      destroyDirectSpeechRecognizer()
    }
    override fun onError(error: Int) {
      if (directSpeechCancelling) return
      val mapped = speechError(error)
      emitSpeechEvent("error", code = mapped.first, message = mapped.second)
      destroyDirectSpeechRecognizer()
    }
    override fun onEvent(eventType: Int, params: Bundle?) = Unit
  }

  private fun speechError(error: Int): Pair<String, String> = when (error) {
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "permission_denied" to "麦克风权限不可用。"
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy" to "系统语音识别正忙，请稍后重试。"
    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "timeout" to "没有听到语音，请重试。"
    SpeechRecognizer.ERROR_NO_MATCH -> "no_speech" to "没有识别到语音内容。"
    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network" to "系统语音服务暂时无法联网识别。"
    SpeechRecognizer.ERROR_AUDIO -> "audio" to "无法读取麦克风音频。"
    else -> "service" to "系统语音识别暂时不可用。"
  }

  private fun emitSpeechEvent(type: String, text: String? = null, code: String? = null, message: String? = null) {
    if (!reactContext.hasActiveReactInstance()) return
    val payload = Arguments.createMap().apply {
      putString("type", type)
      putBoolean("onDevice", directSpeechOnDevice)
      text?.let { putString("text", it) }
      code?.let { putString("code", it) }
      message?.let { putString("message", it) }
    }
    reactContext.runOnJSQueueThread {
      reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("PixorySpeechRecognition", payload)
    }
  }

  private fun cancelDirectSpeechRecognizer(emitCancelled: Boolean) {
    directSpeechCancelling = true
    if (emitCancelled && directSpeechRecognizer != null) emitSpeechEvent("cancelled", code = "cancelled")
    directSpeechRecognizer?.cancel()
    destroyDirectSpeechRecognizer()
  }

  private fun destroyDirectSpeechRecognizer() {
    directSpeechRecognizer?.destroy()
    directSpeechRecognizer = null
    directSpeechListening = false
    directSpeechOnDevice = false
  }

  private fun cancelActiveMediaRecorderInternal() {
    val recorder = activeMediaRecorder
    val file = activeRecordingFile
    activeMediaRecorder = null
    activeRecordingFile = null
    try {
      recorder?.stop()
    } catch (_: Exception) {}
    try {
      recorder?.release()
    } catch (_: Exception) {}
    try {
      if (file != null && file.exists()) {
        file.delete()
      }
    } catch (_: Exception) {}
  }

  override fun onHostResume() = Unit
  override fun onHostPause() = cancelDirectSpeechRecognizer(false).also {
    cancelActiveMediaRecorderInternal()
  }
  override fun onHostDestroy() {
    cancelDirectSpeechRecognizer(false)
    cancelActiveMediaRecorderInternal()
    releaseTextToSpeech()
  }

  override fun onConfigurationChanged(newConfig: Configuration) = Unit

  override fun onTrimMemory(level: Int) {
    if (level >= MEMORY_PRESSURE_RUNNING_LOW_LEVEL) {
      emitMemoryPressure(level)
    }
  }

  @Suppress("OVERRIDE_DEPRECATION")
  override fun onLowMemory() = emitMemoryPressure(MEMORY_PRESSURE_COMPLETE_LEVEL)

  private fun emitMemoryPressure(level: Int) {
    val payload = Arguments.createMap().apply {
      putBoolean("high", true)
      putInt("level", level)
    }
    reactContext.runOnJSQueueThread {
      reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("PixoryMediaMemoryPressure", payload)
    }
  }

  override fun invalidate() {
    cancelDirectSpeechRecognizer(false)
    reactContext.removeLifecycleEventListener(this)
    reactContext.unregisterComponentCallbacks(this)
    ioExecutor.shutdownNow()
    if (latestInstance === this) latestInstance = null
    cancelActiveMediaRecorderInternal()
    releaseTextToSpeech()
    super.invalidate()
  }

  @Volatile
  private var textToSpeech: TextToSpeech? = null
  @Volatile
  private var ttsInitialized = false
  private val ttsLock = Any()

  private fun ensureTextToSpeech(callback: (tts: TextToSpeech?, error: String?) -> Unit) {
    synchronized(ttsLock) {
      val existing = textToSpeech
      if (existing != null && ttsInitialized) {
        callback(existing, null)
        return
      }
      try {
        var localTts: TextToSpeech? = null
        localTts = TextToSpeech(reactContext) { status ->
          synchronized(ttsLock) {
            if (status == TextToSpeech.SUCCESS) {
              ttsInitialized = true
              textToSpeech = localTts
              callback(localTts, null)
            } else {
              ttsInitialized = false
              textToSpeech = null
              callback(null, "TTS_INIT_FAILED")
            }
          }
        }
        textToSpeech = localTts
      } catch (e: Exception) {
        textToSpeech = null
        ttsInitialized = false
        callback(null, e.message ?: "TTS_CREATION_FAILED")
      }
    }
  }

  private fun releaseTextToSpeech() {
    synchronized(ttsLock) {
      try {
        textToSpeech?.stop()
        textToSpeech?.shutdown()
      } catch (_: Exception) {}
      textToSpeech = null
      ttsInitialized = false
    }
  }

  @ReactMethod
  fun getTtsCapabilities(promise: Promise) {
    ensureTextToSpeech { tts, error ->
      if (tts == null) {
        promise.resolve(Arguments.createMap().apply {
          putBoolean("available", false)
          putBoolean("languageAvailable", false)
          putInt("voicesCount", 0)
          putString("error", error ?: "UNKNOWN")
        })
        return@ensureTextToSpeech
      }
      val langStatus = tts.isLanguageAvailable(Locale.CHINESE)
      val langOk = langStatus == TextToSpeech.LANG_AVAILABLE ||
        langStatus == TextToSpeech.LANG_COUNTRY_AVAILABLE ||
        langStatus == TextToSpeech.LANG_COUNTRY_VAR_AVAILABLE
      val voicesCount = try {
        tts.voices?.size ?: 0
      } catch (_: Exception) {
        0
      }
      val defaultEngine = tts.defaultEngine ?: ""
      promise.resolve(Arguments.createMap().apply {
        putBoolean("available", true)
        putBoolean("languageAvailable", langOk)
        putInt("voicesCount", voicesCount)
        putString("enginePackage", defaultEngine)
      })
    }
  }

  @ReactMethod
  fun synthesizeTtsToFile(
    text: String,
    rate: Double,
    pitch: Double,
    targetFilePath: String,
    promise: Promise
  ) {
    if (text.isBlank()) {
      promise.reject("TTS_EMPTY_TEXT", "合成文本不能为空。")
      return
    }
    ensureTextToSpeech { tts, error ->
      if (tts == null) {
        promise.reject("TTS_UNAVAILABLE", error ?: "本地语音引擎不可用。")
        return@ensureTextToSpeech
      }
      try {
        val cleanPath = when {
          targetFilePath.startsWith("file:///") -> targetFilePath.substring(7)
          targetFilePath.startsWith("file://") -> "/" + targetFilePath.substring(7).trimStart('/')
          targetFilePath.startsWith("file:") -> "/" + targetFilePath.substring(5).trimStart('/')
          else -> targetFilePath
        }
        val file = File(cleanPath)
        file.parentFile?.mkdirs()
        if (file.exists()) {
          file.delete()
        }

        val langResult = tts.setLanguage(Locale.CHINESE)
        if (langResult == TextToSpeech.LANG_MISSING_DATA || langResult == TextToSpeech.LANG_NOT_SUPPORTED) {
          val simResult = tts.setLanguage(Locale.SIMPLIFIED_CHINESE)
          if (simResult == TextToSpeech.LANG_MISSING_DATA || simResult == TextToSpeech.LANG_NOT_SUPPORTED) {
            tts.setLanguage(Locale.CHINA)
          }
        }
        tts.setSpeechRate(rate.toFloat().coerceIn(0.5f, 2.5f))
        val safePitch = (1.0f + (pitch.toFloat() / 100f)).coerceIn(0.5f, 2.0f)
        tts.setPitch(safePitch)

        val utteranceId = "pixory_tts_${System.currentTimeMillis()}_${file.name}"
        val params = Bundle().apply {
          putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, utteranceId)
        }

        var completed = false
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
          override fun onStart(id: String?) {}

          override fun onDone(id: String?) {
            if (id == utteranceId && !completed) {
              completed = true
              val result = Arguments.createMap().apply {
                putString("filePath", targetFilePath)
                putDouble("byteSize", file.length().toDouble())
              }
              promise.resolve(result)
            }
          }

          @Deprecated("Deprecated in Java")
          override fun onError(id: String?) {
            if (id == utteranceId && !completed) {
              completed = true
              promise.reject("TTS_SYNTHESIS_FAILED", "本地语音合成失败。")
            }
          }

          override fun onError(id: String?, errorCode: Int) {
            if (id == utteranceId && !completed) {
              completed = true
              promise.reject("TTS_SYNTHESIS_FAILED", "本地语音合成错误: $errorCode")
            }
          }
        })

        val result = tts.synthesizeToFile(text, params, file, utteranceId)
        if (result != TextToSpeech.SUCCESS) {
          promise.reject("TTS_CALL_FAILED", "启动语音合成失败: $result")
        }
      } catch (e: Exception) {
        promise.reject("TTS_EXCEPTION", e.message ?: "语音合成抛出异常。")
      }
    }
  }

  @ReactMethod
  fun stopTtsPlayback(promise: Promise) {
    try {
      textToSpeech?.stop()
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun startAudioRecording(targetFilePath: String, promise: Promise) {
    if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      promise.reject("RECORD_PERMISSION_DENIED", "需要麦克风权限才能录制语音。")
      return
    }
    // 防御性重置：若已有未正常停止的残留录音任务，先行自愈释放
    if (activeMediaRecorder != null) {
      cancelActiveMediaRecorderInternal()
    }
    try {
      val cleanPath = when {
        targetFilePath.startsWith("file:///") -> targetFilePath.substring(7)
        targetFilePath.startsWith("file://") -> "/" + targetFilePath.substring(7).trimStart('/')
        targetFilePath.startsWith("file:") -> "/" + targetFilePath.substring(5).trimStart('/')
        else -> targetFilePath
      }
      val file = File(cleanPath)
      file.parentFile?.mkdirs()
      if (file.exists()) {
        file.delete()
      }
      val recorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        MediaRecorder(reactContext)
      } else {
        @Suppress("DEPRECATION")
        MediaRecorder()
      }
      recorder.setAudioSource(MediaRecorder.AudioSource.MIC)
      recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
      recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
      recorder.setAudioEncodingBitRate(128000)
      recorder.setAudioSamplingRate(44100)
      recorder.setOutputFile(file.absolutePath)
      recorder.prepare()
      recorder.start()

      activeMediaRecorder = recorder
      activeRecordingFile = file
      activeRecordingStartTime = System.currentTimeMillis()

      val result = Arguments.createMap().apply {
        putString("filePath", file.absolutePath)
      }
      promise.resolve(result)
    } catch (e: Exception) {
      cancelActiveMediaRecorderInternal()
      promise.reject("RECORD_START_FAILED", e.message ?: "录音启动失败。")
    }
  }

  @ReactMethod
  fun stopAudioRecording(promise: Promise) {
    val recorder = activeMediaRecorder
    val file = activeRecordingFile
    val startTime = activeRecordingStartTime
    if (recorder == null || file == null) {
      promise.reject("RECORD_NOT_ACTIVE", "当前没有正在进行的录音。")
      return
    }
    try {
      recorder.stop()
      recorder.release()
      activeMediaRecorder = null
      activeRecordingFile = null
      val durationMs = (System.currentTimeMillis() - startTime).coerceAtLeast(0L)
      val result = Arguments.createMap().apply {
        putString("filePath", file.absolutePath)
        putDouble("durationMs", durationMs.toDouble())
        putDouble("fileSize", file.length().toDouble())
      }
      promise.resolve(result)
    } catch (e: Exception) {
      try {
        recorder.release()
      } catch (_: Exception) {}
      activeMediaRecorder = null
      activeRecordingFile = null
      try {
        if (file.exists()) {
          file.delete()
        }
      } catch (_: Exception) {}
      promise.reject("RECORD_STOP_FAILED", e.message ?: "录音停止失败。")
    }
  }

  @ReactMethod
  fun cancelAudioRecording(promise: Promise) {
    cancelActiveMediaRecorderInternal()
    promise.resolve(true)
  }

  @ReactMethod
  fun getAudioRecordingAmplitude(promise: Promise) {
    val recorder = activeMediaRecorder
    if (recorder == null) {
      promise.resolve(0)
      return
    }
    try {
      val amp = recorder.maxAmplitude
      promise.resolve(amp)
    } catch (_: Exception) {
      promise.resolve(0)
    }
  }

  @ReactMethod
  fun copyUriToFileWithProgress(sourceUri: String, destinationUri: String, options: ReadableMap?, promise: Promise) {
    runOnIo(promise, "PIXORY_COPY_FAILED") {
      val taskId = options?.getString("taskId")
      val source = Uri.parse(sourceUri)
      val scheme = source.scheme?.lowercase(Locale.ROOT)
      if (scheme != null && scheme != ContentResolver.SCHEME_CONTENT && scheme != ContentResolver.SCHEME_FILE && scheme != ContentResolver.SCHEME_ANDROID_RESOURCE) {
        throw SecurityException("Unsupported source URI scheme.")
      }
      val destination = fileFromUri(destinationUri)
      destination.parentFile?.mkdirs()
      val totalBytes = resolveSize(source)
      ensureEnoughSpace(destination, totalBytes)
      var copiedBytes = 0L

      try {
        openInput(source).use { input ->
          FileOutputStream(destination).use { output ->
            copiedBytes = copyStream(input, output, taskId, totalBytes)
          }
        }
      } catch (error: Exception) {
        if (destination.exists()) {
          destination.delete()
        }
        throw error
      }

      val result = Arguments.createMap()
      result.putString("uri", destination.toURI().toString())
      result.putDouble("size", copiedBytes.toDouble())
      promise.resolve(result)
    }
  }

  @ReactMethod
  fun copyFileToSafWithProgress(sourceUri: String, destinationDirUri: String, displayName: String, mimeType: String?, options: ReadableMap?, promise: Promise) {
    runOnIo(promise, "PIXORY_SAF_COPY_FAILED") {
      val resolver = reactContext.contentResolver
      val taskId = options?.getString("taskId")
      val source = Uri.parse(sourceUri)
      val totalBytes = resolveSize(source)
      val destinationUri = DocumentsContract.createDocument(
        resolver,
        toDocumentTreeUri(Uri.parse(destinationDirUri)),
        mimeType ?: resolveMimeType(source) ?: "application/octet-stream",
        displayName.ifBlank { resolveDisplayName(source) ?: "pixory-file" }
      ) ?: throw IllegalStateException("Unable to create destination file.")
      var copiedBytes = 0L

      try {
        openInput(source).use { input ->
          resolver.openOutputStream(destinationUri)?.use { output ->
            copiedBytes = copyStream(input, output, taskId, totalBytes)
          } ?: throw IllegalStateException("Unable to open SAF output.")
        }
      } catch (error: Exception) {
        resolver.delete(destinationUri, null, null)
        throw error
      }

      val result = Arguments.createMap()
      result.putString("uri", destinationUri.toString())
      result.putDouble("size", copiedBytes.toDouble())
      promise.resolve(result)
    }
  }

  @ReactMethod
  fun getVideoMetadata(sourceUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_METADATA_FAILED") {
      val retriever = MediaMetadataRetriever()
      try {
      setRetrieverSource(retriever, sourceUri)
      var width = metadataInt(retriever, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
      var height = metadataInt(retriever, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
      val rotation = metadataInt(retriever, MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)
      if (rotation == 90 || rotation == 270) {
        val rotatedWidth = height
        height = width
        width = rotatedWidth
      }
      val result = Arguments.createMap()
      result.putDouble("durationMs", metadataLong(retriever, MediaMetadataRetriever.METADATA_KEY_DURATION).toDouble())
      result.putInt("width", width)
      result.putInt("height", height)
      result.putInt("rotation", rotation)
      result.putString("mimeType", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE) ?: resolveMimeType(Uri.parse(sourceUri)))
      result.putDouble("fileSize", resolveSize(Uri.parse(sourceUri)).toDouble())
      promise.resolve(result)
      } finally {
        retriever.release()
      }
    }
  }

  @ReactMethod
  fun createVideoThumbnail(sourceUri: String, destinationUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_THUMBNAIL_FAILED") {
      val retriever = MediaMetadataRetriever()
      var bitmap: Bitmap? = null
      try {
        setRetrieverSource(retriever, sourceUri)
        val durationMs = metadataLong(retriever, MediaMetadataRetriever.METADATA_KEY_DURATION)
        val firstTimeUs = if (durationMs > 1000L) {
          ((durationMs * 12L) / 100L).coerceAtMost(8000L) * 1000L
        } else {
          0L
        }
        var selected = extractScaledFrameSync(retriever, firstTimeUs)
        if (selected != null && durationMs > 1500L && sampleBitmapAverageLuma(selected) < 0.06) {
          val retryTimeUs = ((durationMs * 25L) / 100L).coerceAtMost(15000L) * 1000L
          if (retryTimeUs > firstTimeUs + 500_000L) {
            val retryFrame = extractScaledFrameSync(retriever, retryTimeUs)
            if (retryFrame != null) {
              if (sampleBitmapAverageLuma(retryFrame) > sampleBitmapAverageLuma(selected)) {
                selected.recycle()
                selected = retryFrame
              } else {
                retryFrame.recycle()
              }
            }
          }
        }
        bitmap = selected ?: throw IllegalStateException("Unable to read a video frame.")
        val destination = fileFromUri(destinationUri)
        destination.parentFile?.mkdirs()
        FileOutputStream(destination).use { output ->
          bitmap.compress(Bitmap.CompressFormat.JPEG, 82, output)
        }

        val result = Arguments.createMap()
        result.putString("uri", destination.toURI().toString())
        result.putDouble("size", destination.length().toDouble())
        promise.resolve(result)
      } finally {
        bitmap?.recycle()
        retriever.release()
      }
    }
  }

  private fun extractScaledFrameSync(retriever: MediaMetadataRetriever, timeUs: Long): Bitmap? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      retriever.getScaledFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, THUMBNAIL_MAX_SIZE, THUMBNAIL_MAX_SIZE)
    } else {
      retriever.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
    }
  }

  private fun sampleBitmapAverageLuma(bitmap: Bitmap): Double {
    val w = bitmap.width
    val h = bitmap.height
    if (w <= 0 || h <= 0) return 0.0
    val stepX = max(1, w / 16)
    val stepY = max(1, h / 16)
    var sum = 0.0
    var count = 0
    var y = 0
    while (y < h) {
      var x = 0
      while (x < w) {
        val pixel = bitmap.getPixel(x, y)
        val r = (pixel shr 16) and 0xff
        val g = (pixel shr 8) and 0xff
        val b = pixel and 0xff
        sum += (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
        count += 1
        x += stepX
      }
      y += stepY
    }
    return if (count > 0) sum / count else 0.0
  }

  @ReactMethod
  fun getPdfPageCount(sourceUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_PDF_PAGE_COUNT_FAILED") {
      openPdfDescriptor(Uri.parse(sourceUri)).use { descriptor ->
        PdfRenderer(descriptor).use { renderer ->
          promise.resolve(renderer.pageCount)
        }
      }
    }
  }

  @ReactMethod
  fun renderPdfPageToFile(sourceUri: String, pageIndex: Int, destinationUri: String, width: Int, promise: Promise) {
    runOnIo(promise, "PIXORY_PDF_RENDER_FAILED") {
      val safeWidth = width.coerceIn(240, 3840)
      var computedHeight = safeWidth
      val destination = fileFromUri(destinationUri)
      destination.parentFile?.mkdirs()
      openPdfDescriptor(Uri.parse(sourceUri)).use { descriptor ->
        PdfRenderer(descriptor).use { renderer ->
          if (pageIndex < 0 || pageIndex >= renderer.pageCount) {
            throw IllegalArgumentException("Invalid PDF page index: $pageIndex")
          }
          renderer.openPage(pageIndex).use { page ->
            val safeHeight = ((page.height.toFloat() / page.width.toFloat()) * safeWidth).toInt().coerceAtLeast(1)
            computedHeight = safeHeight
            val bitmap = Bitmap.createBitmap(safeWidth, safeHeight, Bitmap.Config.ARGB_8888)
            try {
              bitmap.eraseColor(Color.WHITE)
              page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
              FileOutputStream(destination).use { output ->
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)
              }
            } finally {
              bitmap.recycle()
            }
          }
        }
      }

      val result = Arguments.createMap()
      result.putString("uri", destination.toURI().toString())
      result.putDouble("size", destination.length().toDouble())
      promise.resolve(result)
    }
  }

  @ReactMethod
  fun extractPdfText(sourceUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_PDF_TEXT_EXTRACTION_FAILED") {
      PDFBoxResourceLoader.init(reactContext)
      openInput(Uri.parse(sourceUri)).use { input ->
        PDDocument.load(input).use { document ->
          val text = PDFTextStripper().getText(document).trim()
          val result = Arguments.createMap()
          result.putString("text", text)
          result.putInt("pageCount", document.numberOfPages)
          promise.resolve(result)
        }
      }
    }
  }

  @ReactMethod
  fun saveVideoToMediaStore(sourceUri: String, displayName: String, promise: Promise) {
    runOnIo(promise, "PIXORY_SAVE_VIDEO_FAILED") {
      val resolver = reactContext.contentResolver
      val safeName = displayName.ifBlank { "pixory-video.mp4" }
      val values = ContentValues().apply {
        put(MediaStore.Video.Media.DISPLAY_NAME, safeName)
        put(MediaStore.Video.Media.MIME_TYPE, resolveMimeType(Uri.parse(sourceUri)) ?: "video/mp4")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Pixory")
          put(MediaStore.Video.Media.IS_PENDING, 1)
        }
      }
      val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
      } else {
        MediaStore.Video.Media.EXTERNAL_CONTENT_URI
      }
      val destinationUri = resolver.insert(collection, values) ?: throw IllegalStateException("Unable to create system video item.")
      try {
        openInput(Uri.parse(sourceUri)).use { input ->
          resolver.openOutputStream(destinationUri)?.use { output ->
            copyStream(input, output, null, resolveSize(Uri.parse(sourceUri)))
          } ?: throw IllegalStateException("Unable to open system video output.")
        }
      } catch (error: Exception) {
        resolver.delete(destinationUri, null, null)
        throw error
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        values.clear()
        values.put(MediaStore.Video.Media.IS_PENDING, 0)
        resolver.update(destinationUri, values, null, null)
      }
      promise.resolve(destinationUri.toString())
    }
  }

  @ReactMethod
  fun saveImageToMediaStore(sourceUri: String, displayName: String, albumName: String?, promise: Promise) {
    runOnIo(promise, "PIXORY_SAVE_IMAGE_FAILED") {
      val resolver = reactContext.contentResolver
      val source = Uri.parse(sourceUri)
      val safeName = displayName.ifBlank { resolveDisplayName(source) ?: "pixory-image.jpg" }
      val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
        put(MediaStore.Images.Media.MIME_TYPE, resolveMimeType(source) ?: "image/jpeg")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + sanitizeAlbumName(albumName))
          put(MediaStore.Images.Media.IS_PENDING, 1)
        }
      }
      val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
      } else {
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI
      }
      val destinationUri = resolver.insert(collection, values) ?: throw IllegalStateException("Unable to create system image item.")
      try {
        openInput(source).use { input ->
          resolver.openOutputStream(destinationUri)?.use { output ->
            copyStream(input, output, null, resolveSize(source))
          } ?: throw IllegalStateException("Unable to open system image output.")
        }
      } catch (error: Exception) {
        resolver.delete(destinationUri, null, null)
        throw error
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        values.clear()
        values.put(MediaStore.Images.Media.IS_PENDING, 0)
        resolver.update(destinationUri, values, null, null)
      }
      promise.resolve(destinationUri.toString())
    }
  }

  @ReactMethod
  fun computeFileSha256(sourceUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_HASH_FAILED") {
      val digest = MessageDigest.getInstance("SHA-256")
      val buffer = ByteArray(STREAM_BUFFER_SIZE)
      openInput(Uri.parse(sourceUri)).use { input ->
        while (true) {
          val read = input.read(buffer)
          if (read < 0) break
          digest.update(buffer, 0, read)
        }
      }
      promise.resolve(bytesToHex(digest.digest()))
    }
  }

  @ReactMethod
  fun computeImageDominantColor(sourceUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_DOMINANT_COLOR_FAILED") {
      val uri = Uri.parse(sourceUri)
      val bitmap = decodeSampledStreamBitmap(uri, 256)
        ?: throw IllegalArgumentException("Unable to decode image for dominant color.")
      var scaled: Bitmap? = null
      val payload = try {
        val target = Bitmap.createScaledBitmap(bitmap, 24, 24, true)
        scaled = target
        var vividWeightSum = 0.0
        var vividHueSin = 0.0
        var vividHueCos = 0.0
        var vividR = 0.0
        var vividG = 0.0
        var vividB = 0.0
        var allWeightSum = 0.0
        var allR = 0.0
        var allG = 0.0
        var allB = 0.0

        for (y in 0 until 24) {
          for (x in 0 until 24) {
            val pixel = target.getPixel(x, y)
            val alpha = (pixel ushr 24) and 0xff
            if (alpha < 40) continue
            val r = (pixel shr 16) and 0xff
            val g = (pixel shr 8) and 0xff
            val b = pixel and 0xff
            val maxC = maxOf(r, g, b) / 255.0
            val minC = minOf(r, g, b) / 255.0
            val delta = maxC - minC
            val sat = if (maxC > 0.0) delta / maxC else 0.0
            val lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255.0

            allR += r
            allG += g
            allB += b
            allWeightSum += 1.0

            if (sat >= 0.16 && lum in 0.12..0.90) {
              var hue = when {
                delta == 0.0 -> 0.0
                maxC == r / 255.0 -> 60.0 * ((((g - b) / 255.0) / delta + 6.0) % 6.0)
                maxC == g / 255.0 -> 60.0 * (((b - r) / 255.0) / delta + 2.0)
                else -> 60.0 * (((r - g) / 255.0) / delta + 4.0)
              }
              if (hue < 0.0) hue += 360.0
              val w = 0.35 + sat * 1.4
              val rad = Math.toRadians(hue)
              vividHueSin += Math.sin(rad) * w
              vividHueCos += Math.cos(rad) * w
              vividR += r * w
              vividG += g * w
              vividB += b * w
              vividWeightSum += w
            }
          }
        }

        val map = Arguments.createMap()
        if (vividWeightSum > 8.0) {
          val outR = (vividR / vividWeightSum).toInt().coerceIn(0, 255)
          val outG = (vividG / vividWeightSum).toInt().coerceIn(0, 255)
          val outB = (vividB / vividWeightSum).toInt().coerceIn(0, 255)
          var meanHue = Math.toDegrees(Math.atan2(vividHueSin, vividHueCos))
          if (meanHue < 0.0) meanHue += 360.0
          map.putString("hex", String.format("#%02X%02X%02X", outR, outG, outB))
          map.putDouble("hue", meanHue)
        } else if (allWeightSum > 0.0) {
          val outR = (allR / allWeightSum).toInt().coerceIn(0, 255)
          val outG = (allG / allWeightSum).toInt().coerceIn(0, 255)
          val outB = (allB / allWeightSum).toInt().coerceIn(0, 255)
          map.putString("hex", String.format("#%02X%02X%02X", outR, outG, outB))
          map.putDouble("hue", -1.0)
        } else {
          map.putString("hex", "#808080")
          map.putDouble("hue", -1.0)
        }
        map
      } finally {
        if (scaled != null && scaled !== bitmap) {
          scaled.recycle()
        }
        bitmap.recycle()
      }
      promise.resolve(payload)
    }
  }

  private fun decodeSampledStreamBitmap(uri: Uri, targetMaxDim: Int = 256): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    openInput(uri).use { input ->
      BitmapFactory.decodeStream(input, null, bounds)
    }
    val decodeOptions = BitmapFactory.Options().apply {
      inPreferredConfig = Bitmap.Config.ARGB_8888
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        inPreferredColorSpace = ColorSpace.get(ColorSpace.Named.SRGB)
      }
      val maxDim = max(bounds.outWidth, bounds.outHeight)
      var sample = 1
      while (maxDim / (sample * 2) >= targetMaxDim) {
        sample *= 2
      }
      inSampleSize = sample
    }
    return openInput(uri).use { input ->
      BitmapFactory.decodeStream(input, null, decodeOptions)
    }
  }

  @ReactMethod
  fun computeImageVisualFeatures(sourceUri: String, includeStructural: Boolean, promise: Promise) {
    runOnIo(promise, "PIXORY_VISUAL_FEATURES_FAILED") {
      val uri = Uri.parse(sourceUri)
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      openInput(uri).use { input ->
        BitmapFactory.decodeStream(input, null, bounds)
      }
      val decodeOptions = BitmapFactory.Options().apply {
        inPreferredConfig = Bitmap.Config.ARGB_8888
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          inPreferredColorSpace = ColorSpace.get(ColorSpace.Named.SRGB)
        }
        val maxDim = max(bounds.outWidth, bounds.outHeight)
        var sample = 1
        while (maxDim / (sample * 2) >= 256) {
          sample *= 2
        }
        inSampleSize = sample
      }
      val bitmap = openInput(uri).use { input ->
        BitmapFactory.decodeStream(input, null, decodeOptions)
      } ?: throw IllegalArgumentException("Unable to decode image for visual features.")

      val pixels64: IntArray
      try {
        pixels64 = downsampleBitmapArea64(bitmap)
      } finally {
        bitmap.recycle()
      }

      val colorResult = extractOklabColorProfileFrom64(pixels64)
        ?: throw IllegalStateException("No opaque pixels available for visual features.")
      val pixels32 = pool64To32Rgba(pixels64)
      val spatial = extractSpatialDescriptorsFrom32(pixels32, includeStructural)

      val payload = Arguments.createMap()
      payload.putString("dominantHex", colorResult.dominantHex)
      payload.putDouble("dominantHue", colorResult.dominantHue)
      payload.putDouble("dominantL", colorResult.dominantL)
      payload.putDouble("dominantS", colorResult.dominantS)
      payload.putDouble("dominantOkHue", colorResult.dominantOkHue)
      payload.putString("paletteVec", colorResult.paletteVec)
      payload.putString("paletteJson", colorResult.paletteJson)
      payload.putString("pHash", spatial.pHash)
      payload.putString("pHashFlip", spatial.pHashFlip)
      payload.putString("cldL", spatial.cldL)
      payload.putString("cldAb", spatial.cldAb)
      payload.putString("miniEhd", spatial.miniEhd)
      promise.resolve(payload)
    }
  }

  private fun downsampleBitmapArea64(bitmap: Bitmap): IntArray {
    val srcW = bitmap.width
    val srcH = bitmap.height
    if (srcW <= 0 || srcH <= 0) {
      throw IllegalArgumentException("Invalid bitmap dimensions.")
    }
    val allPixels = IntArray(srcW * srcH)
    bitmap.getPixels(allPixels, 0, srcW, 0, 0, srcW, srcH)
    val out = IntArray(64 * 64)
    for (dy in 0 until 64) {
      val y0 = (dy * srcH) / 64
      val y1 = max(y0 + 1, ((dy + 1) * srcH) / 64)
      val stepY = max(1, (y1 - y0) / 8)
      for (dx in 0 until 64) {
        val x0 = (dx * srcW) / 64
        val x1 = max(x0 + 1, ((dx + 1) * srcW) / 64)
        val stepX = max(1, (x1 - x0) / 8)
        var sumA = 0L
        var sumR = 0L
        var sumG = 0L
        var sumB = 0L
        var cnt = 0L
        var sy = y0
        while (sy < y1) {
          val rowOff = sy * srcW
          var sx = x0
          while (sx < x1) {
            val px = allPixels[rowOff + sx]
            sumA += (px ushr 24) and 0xff
            sumR += (px ushr 16) and 0xff
            sumG += (px ushr 8) and 0xff
            sumB += px and 0xff
            cnt += 1L
            sx += stepX
          }
          sy += stepY
        }
        val aOut = ((sumA + cnt / 2L) / cnt).toInt().coerceIn(0, 255)
        val rOut = ((sumR + cnt / 2L) / cnt).toInt().coerceIn(0, 255)
        val gOut = ((sumG + cnt / 2L) / cnt).toInt().coerceIn(0, 255)
        val bOut = ((sumB + cnt / 2L) / cnt).toInt().coerceIn(0, 255)
        out[dy * 64 + dx] = (aOut shl 24) or (rOut shl 16) or (gOut shl 8) or bOut
      }
    }
    return out
  }

  private fun pool64To32Rgba(pixels64: IntArray): IntArray {
    val out = IntArray(32 * 32)
    for (y in 0 until 32) {
      val sy0 = y * 2
      val sy1 = sy0 + 1
      for (x in 0 until 32) {
        val sx0 = x * 2
        val sx1 = sx0 + 1
        val p00 = pixels64[sy0 * 64 + sx0]
        val p01 = pixels64[sy0 * 64 + sx1]
        val p10 = pixels64[sy1 * 64 + sx0]
        val p11 = pixels64[sy1 * 64 + sx1]
        val a = (((p00 ushr 24) and 0xff) + ((p01 ushr 24) and 0xff) + ((p10 ushr 24) and 0xff) + ((p11 ushr 24) and 0xff) + 2) shr 2
        val r = (((p00 ushr 16) and 0xff) + ((p01 ushr 16) and 0xff) + ((p10 ushr 16) and 0xff) + ((p11 ushr 16) and 0xff) + 2) shr 2
        val g = (((p00 ushr 8) and 0xff) + ((p01 ushr 8) and 0xff) + ((p10 ushr 8) and 0xff) + ((p11 ushr 8) and 0xff) + 2) shr 2
        val b = ((p00 and 0xff) + (p01 and 0xff) + (p10 and 0xff) + (p11 and 0xff) + 2) shr 2
        out[y * 32 + x] = (a shl 24) or (r shl 16) or (g shl 8) or b
      }
    }
    return out
  }

  private data class NativeOklabColorResult(
    val dominantHex: String,
    val dominantHue: Double,
    val dominantL: Double,
    val dominantS: Double,
    val dominantOkHue: Double,
    val paletteVec: String,
    val paletteJson: String,
  )

  private data class NativeSpatialDescriptors(
    val pHash: String,
    val pHashFlip: String,
    val cldL: String,
    val cldAb: String,
    val miniEhd: String,
  )

  private fun srgbChannelToLinear(channel8: Int): Double {
    val c = channel8.coerceIn(0, 255) / 255.0
    return if (c <= 0.04045) c / 12.92 else Math.pow((c + 0.055) / 1.055, 2.4)
  }

  private fun linearChannelToSrgb(linear: Double): Int {
    val c = linear.coerceIn(0.0, 1.0)
    val srgb = if (c <= 0.0031308) c * 12.92 else 1.055 * Math.pow(c, 1.0 / 2.4) - 0.055
    return (srgb * 255.0).roundToInt().coerceIn(0, 255)
  }

  private fun srgbPixelToOklab(r: Int, g: Int, b: Int, out: DoubleArray) {
    val lr = srgbChannelToLinear(r)
    val lg = srgbChannelToLinear(g)
    val lb = srgbChannelToLinear(b)
    val l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb
    val m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb
    val s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb
    val l_ = Math.cbrt(l)
    val m_ = Math.cbrt(m)
    val s_ = Math.cbrt(s)
    out[0] = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
    out[1] = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
    out[2] = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  }

  private fun oklabToLinearSrgb(L: Double, a: Double, b: Double): DoubleArray {
    val l_ = L + 0.3963377774 * a + 0.2158037573 * b
    val m_ = L - 0.1055613458 * a - 0.0638541728 * b
    val s_ = L - 0.0894841775 * a - 1.2914855480 * b
    val l = l_ * l_ * l_
    val m = m_ * m_ * m_
    val s = s_ * s_ * s_
    return doubleArrayOf(
      +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    )
  }

  private fun computeMaxSaturation(a_: Double, b_: Double): Double {
    val k0: Double; val k1: Double; val k2: Double; val k3: Double; val k4: Double
    val wl: Double; val wm: Double; val ws: Double
    if (-1.88170328 * a_ - 0.80936493 * b_ > 1.0) {
      k0 = +1.19086277; k1 = +1.76576728; k2 = +0.59662641; k3 = +0.75515197; k4 = +0.56771245
      wl = +4.0767416621; wm = -3.3077115913; ws = +0.2309699292
    } else if (1.81444104 * a_ - 1.19445276 * b_ > 1.0) {
      k0 = +0.73956515; k1 = -0.45954404; k2 = +0.08285427; k3 = +0.12541070; k4 = +0.14503204
      wl = -1.2684380046; wm = +2.6097574011; ws = -0.3413193965
    } else {
      k0 = +1.35733652; k1 = -0.00915799; k2 = -1.15130210; k3 = -0.50559606; k4 = +0.00692167
      wl = -0.0041960863; wm = -0.7034186147; ws = +1.7076147010
    }
    var S = k0 + k1 * a_ + k2 * b_ + k3 * a_ * a_ + k4 * a_ * b_
    val kL = +0.3963377774 * a_ + 0.2158037573 * b_
    val kM = -0.1055613458 * a_ - 0.0638541728 * b_
    val kS = -0.0894841775 * a_ - 1.2914855480 * b_
    val l_ = 1.0 + S * kL
    val m_ = 1.0 + S * kM
    val s_ = 1.0 + S * kS
    val l = l_ * l_ * l_
    val m = m_ * m_ * m_
    val s = s_ * s_ * s_
    val lDs = 3.0 * kL * l_ * l_
    val mDs = 3.0 * kM * m_ * m_
    val sDs = 3.0 * kS * s_ * s_
    val lDs2 = 6.0 * kL * kL * l_
    val mDs2 = 6.0 * kM * kM * m_
    val sDs2 = 6.0 * kS * kS * s_
    val f = wl * l + wm * m + ws * s
    val f1 = wl * lDs + wm * mDs + ws * sDs
    val f2 = wl * lDs2 + wm * mDs2 + ws * sDs2
    val denom = f1 * f1 - 0.5 * f * f2
    if (abs(denom) > 1e-12) {
      S -= (f * f1) / denom
    }
    return max(1e-4, S)
  }

  private fun computeMaxChromaInSrgb(L: Double, a_: Double, b_: Double): Double {
    if (L <= 0.0 || L >= 1.0) return 0.0
    val sCusp = computeMaxSaturation(a_, b_)
    val rgb1 = oklabToLinearSrgb(1.0, sCusp * a_, sCusp * b_)
    val maxRgb = max(rgb1[0], max(rgb1[1], max(rgb1[2], 1e-9)))
    val lCusp = Math.cbrt(1.0 / maxRgb)
    val cCusp = lCusp * sCusp
    if (L <= lCusp) {
      return if (lCusp > 1e-6) (cCusp * L) / lCusp else 0.0
    }
    var c = cCusp * ((1.0 - L) / max(1e-6, 1.0 - lCusp))
    val kL = +0.3963377774 * a_ + 0.2158037573 * b_
    val kM = -0.1055613458 * a_ - 0.0638541728 * b_
    val kS = -0.0894841775 * a_ - 1.2914855480 * b_
    for (step in 0 until 2) {
      val l_ = L + c * kL
      val m_ = L + c * kM
      val s_ = L + c * kS
      val l = l_ * l_ * l_
      val m = m_ * m_ * m_
      val s = s_ * s_ * s_
      val lDc = 3.0 * kL * l_ * l_
      val mDc = 3.0 * kM * m_ * m_
      val sDc = 3.0 * kS * s_ * s_
      val lDc2 = 6.0 * kL * kL * l_
      val mDc2 = 6.0 * kM * kM * m_
      val sDc2 = 6.0 * kS * kS * s_

      val vals = arrayOf(
        doubleArrayOf(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s - 1.0, +4.0767416621 * lDc - 3.3077115913 * mDc + 0.2309699292 * sDc, +4.0767416621 * lDc2 - 3.3077115913 * mDc2 + 0.2309699292 * sDc2),
        doubleArrayOf(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s - 1.0, -1.2684380046 * lDc + 2.6097574011 * mDc - 0.3413193965 * sDc, -1.2684380046 * lDc2 + 2.6097574011 * mDc2 - 0.3413193965 * sDc2),
        doubleArrayOf(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s - 1.0, -0.0041960863 * lDc - 0.7034186147 * mDc + 1.7076147010 * sDc, -0.0041960863 * lDc2 - 0.7034186147 * mDc2 + 1.7076147010 * sDc2),
      )
      var bestDelta = 0.0
      var bestT = Double.POSITIVE_INFINITY
      for (triple in vals) {
        val f = triple[0]; val f1 = triple[1]; val f2 = triple[2]
        if (f1 <= 1e-9) continue
        val denom = f1 * f1 - 0.5 * f * f2
        if (abs(denom) <= 1e-12) continue
        val delta = -(f * f1) / denom
        val nextC = c + delta
        if (nextC > 0.0 && nextC < bestT) {
          bestT = nextC
          bestDelta = delta
        }
      }
      if (!bestT.isFinite()) break
      c = max(0.0, c + bestDelta)
    }
    return max(0.0, c)
  }

  private fun oklabToRelativeSaturation(L: Double, a: Double, b: Double): Double {
    val c = Math.hypot(a, b)
    if (c < 1e-6 || L <= 0.001 || L >= 0.999) return 0.0
    val cMax = computeMaxChromaInSrgb(L, a / c, b / c)
    if (cMax <= 1e-6) return 0.0
    return (c / cMax).coerceIn(0.0, 1.0)
  }

  private fun normalizeHueDeg(deg: Double): Double {
    if (!deg.isFinite()) return 0.0
    val wrapped = ((deg % 360.0) + 360.0) % 360.0
    return if (wrapped >= 359.999) 0.0 else wrapped
  }

  private fun quantizeOklabAb(value: Double): Int {
    val scaled = ((value / 0.35) * 127.0).roundToInt() + 128
    return scaled.coerceIn(1, 255)
  }

  private fun resolveHueBucketFromColor(hsvHue: Double, oklabL: Double, oklabC: Double): String {
    if (oklabC < 0.032 || oklabL < 0.08 || oklabL > 0.96) return "monochrome"
    val h = normalizeHueDeg(hsvHue).roundToInt() % 360
    return when {
      h >= 330 || h < 22 -> "red"
      h < 48 -> "orange"
      h < 75 -> "yellow"
      h < 168 -> "green"
      h < 252 -> "blue"
      else -> "purple"
    }
  }

  private fun extractOklabColorProfileFrom64(pixels64: IntArray): NativeOklabColorResult? {
    val width = 64
    val height = 64
    val pixelCount = width * height
    val pxL = DoubleArray(pixelCount)
    val pxA = DoubleArray(pixelCount)
    val pxB = DoubleArray(pixelCount)
    val pxC = DoubleArray(pixelCount)
    val pxValid = BooleanArray(pixelCount)

    val histSize = 512
    val borderBinCount = IntArray(histSize)
    val borderSumL = DoubleArray(histSize)
    val borderSumA = DoubleArray(histSize)
    val borderSumB = DoubleArray(histSize)
    var validBorderCount = 0
    var totalValidCount = 0
    val labTmp = DoubleArray(3)

    fun binIndexOf(L: Double, a: Double, b: Double): Int {
      val lIdx = floor(L * 8.0).toInt().coerceIn(0, 7)
      val aIdx = floor(((a + 0.35) / 0.70) * 8.0).toInt().coerceIn(0, 7)
      val bIdx = floor(((b + 0.35) / 0.70) * 8.0).toInt().coerceIn(0, 7)
      return (lIdx shl 6) or (aIdx shl 3) or bIdx
    }

    for (y in 0 until height) {
      val isBorderY = y == 0 || y == height - 1
      for (x in 0 until width) {
        val idx = y * width + x
        val px = pixels64[idx]
        val alpha = (px ushr 24) and 0xff
        if (alpha < 28) continue
        val r = (px ushr 16) and 0xff
        val g = (px ushr 8) and 0xff
        val b = px and 0xff
        srgbPixelToOklab(r, g, b, labTmp)
        val l = labTmp[0]; val a = labTmp[1]; val bb = labTmp[2]
        val c = Math.hypot(a, bb)
        pxL[idx] = l; pxA[idx] = a; pxB[idx] = bb; pxC[idx] = c; pxValid[idx] = true
        totalValidCount += 1
        if (isBorderY || x == 0 || x == width - 1) {
          val bin = binIndexOf(l, a, bb)
          borderBinCount[bin] += 1
          borderSumL[bin] += l
          borderSumA[bin] += a
          borderSumB[bin] += bb
          validBorderCount += 1
        }
      }
    }
    if (totalValidCount == 0) return null

    var hasUniformBg = false
    var bgL = 0.0; var bgA = 0.0; var bgB = 0.0
    if (validBorderCount >= 16) {
      var bestBin = -1
      var bestCount = 0
      for (bin in 0 until histSize) {
        if (borderBinCount[bin] > bestCount) {
          bestCount = borderBinCount[bin]
          bestBin = bin
        }
      }
      if (bestBin >= 0 && bestCount.toDouble() / validBorderCount >= 0.30) {
        hasUniformBg = true
        bgL = borderSumL[bestBin] / bestCount
        bgA = borderSumA[bestBin] / bestCount
        bgB = borderSumB[bestBin] / bestCount
      }
    }

    val pxWeight = DoubleArray(pixelCount)
    val histW = DoubleArray(histSize)
    val histL = DoubleArray(histSize)
    val histA = DoubleArray(histSize)
    val histB = DoubleArray(histSize)
    var chromaticPixels = 0

    for (y in 0 until height) {
      val ny = (y + 0.5) / height - 0.5
      for (x in 0 until width) {
        val idx = y * width + x
        if (!pxValid[idx]) continue
        val l = pxL[idx]; val a = pxA[idx]; val b = pxB[idx]; val c = pxC[idx]
        if (c >= 0.032 && l >= 0.08 && l <= 0.96) {
          chromaticPixels += 1
        }
        var wBorder = 1.0
        if (hasUniformBg) {
          val dl = l - bgL; val da = a - bgA; val db = b - bgB
          if (dl * dl + da * da + db * db < 0.04 * 0.04) {
            wBorder = 0.25
          }
        }
        val nx = (x + 0.5) / width - 0.5
        val r2 = nx * nx + ny * ny
        val w = wBorder * exp(-r2 / 0.18) * (1.0 + 2.5 * Math.pow(c, 1.2))
        pxWeight[idx] = w
        val bin = binIndexOf(l, a, b)
        histW[bin] += w
        histL[bin] += l * w
        histA[bin] += a * w
        histB[bin] += b * w
      }
    }

    val binList = ArrayList<DoubleArray>()
    var bestStartIdx = 0
    for (bin in 0 until histSize) {
      val w = histW[bin]
      if (w <= 0.0) continue
      if (binList.isEmpty() || w > binList[bestStartIdx][0]) {
        bestStartIdx = binList.size
      }
      binList.add(doubleArrayOf(w, histL[bin] / w, histA[bin] / w, histB[bin] / w))
    }
    if (binList.isEmpty()) return null

    val targetK = min(5, binList.size)
    val centL = DoubleArray(targetK)
    val centA = DoubleArray(targetK)
    val centB = DoubleArray(targetK)
    centL[0] = binList[bestStartIdx][1]
    centA[0] = binList[bestStartIdx][2]
    centB[0] = binList[bestStartIdx][3]

    val minBinDistSq = DoubleArray(binList.size) { i ->
      val dl = binList[i][1] - centL[0]
      val da = binList[i][2] - centA[0]
      val db = binList[i][3] - centB[0]
      dl * dl + da * da + db * db
    }

    for (cIdx in 1 until targetK) {
      var pickIdx = 0
      var pickScore = -1.0
      for (i in binList.indices) {
        val score = binList[i][0] * minBinDistSq[i]
        if (score > pickScore) {
          pickScore = score
          pickIdx = i
        }
      }
      centL[cIdx] = binList[pickIdx][1]
      centA[cIdx] = binList[pickIdx][2]
      centB[cIdx] = binList[pickIdx][3]
      for (i in binList.indices) {
        val dl = binList[i][1] - centL[cIdx]
        val da = binList[i][2] - centA[cIdx]
        val db = binList[i][3] - centB[cIdx]
        val d2 = dl * dl + da * da + db * db
        if (d2 < minBinDistSq[i]) minBinDistSq[i] = d2
      }
    }

    val clusterSumW = DoubleArray(targetK)
    val clusterSumL = DoubleArray(targetK)
    val clusterSumA = DoubleArray(targetK)
    val clusterSumB = DoubleArray(targetK)

    for (iter in 0 until 8) {
      clusterSumW.fill(0.0); clusterSumL.fill(0.0); clusterSumA.fill(0.0); clusterSumB.fill(0.0)
      for (idx in 0 until pixelCount) {
        if (!pxValid[idx]) continue
        val l = pxL[idx]; val a = pxA[idx]; val b = pxB[idx]; val w = pxWeight[idx]
        var bestC = 0
        var bestDist = Double.POSITIVE_INFINITY
        for (k in 0 until targetK) {
          val dl = l - centL[k]; val da = a - centA[k]; val db = b - centB[k]
          val d2 = dl * dl + da * da + db * db
          if (d2 < bestDist) {
            bestDist = d2
            bestC = k
          }
        }
        clusterSumW[bestC] += w
        clusterSumL[bestC] += l * w
        clusterSumA[bestC] += a * w
        clusterSumB[bestC] += b * w
      }
      var maxShiftSq = 0.0
      for (k in 0 until targetK) {
        val w = clusterSumW[k]
        if (w <= 0.0) continue
        val nl = clusterSumL[k] / w
        val na = clusterSumA[k] / w
        val nb = clusterSumB[k] / w
        val shift = (nl - centL[k]) * (nl - centL[k]) + (na - centA[k]) * (na - centA[k]) + (nb - centB[k]) * (nb - centB[k])
        if (shift > maxShiftSq) maxShiftSq = shift
        centL[k] = nl; centA[k] = na; centB[k] = nb
      }
      if (maxShiftSq < 1e-7) break
    }

    val rawClusters = ArrayList<DoubleArray>()
    for (k in 0 until targetK) {
      if (clusterSumW[k] > 0.0) {
        rawClusters.add(doubleArrayOf(centL[k], centA[k], centB[k], clusterSumW[k]))
      }
    }
    rawClusters.sortByDescending { it[3] }

    val merged = ArrayList<DoubleArray>()
    val mergeSq = 0.045 * 0.045
    for (cand in rawClusters) {
      var absorbed = false
      for (target in merged) {
        val dl = cand[0] - target[0]; val da = cand[1] - target[1]; val db = cand[2] - target[2]
        if (dl * dl + da * da + db * db < mergeSq) {
          val sumW = target[3] + cand[3]
          target[0] = (target[0] * target[3] + cand[0] * cand[3]) / sumW
          target[1] = (target[1] * target[3] + cand[1] * cand[3]) / sumW
          target[2] = (target[2] * target[3] + cand[2] * cand[3]) / sumW
          target[3] = sumW
          absorbed = true
          break
        }
      }
      if (!absorbed) merged.add(cand.copyOf())
    }
    merged.sortByDescending { it[3] }
    val count = min(5, merged.size)
    if (count == 0) return null

    val totalW = max(1e-9, merged.take(count).sumOf { it[3] })
    val qWeights = IntArray(count)
    val rems = ArrayList<Pair<Int, Double>>(count)
    var assigned = 0
    for (i in 0 until count) {
      val exact = (merged[i][3] / totalW) * 255.0
      val base = max(1, floor(exact).toInt())
      qWeights[i] = base
      assigned += base
      rems.add(Pair(i, exact - floor(exact)))
    }
    if (assigned < 255) {
      rems.sortWith(compareByDescending<Pair<Int, Double>> { it.second }.thenBy { it.first })
      var idx = 0
      while (assigned < 255) {
        qWeights[rems[idx % count].first] += 1
        assigned += 1
        idx += 1
      }
    } else if (assigned > 255) {
      rems.sortWith(compareBy<Pair<Int, Double>> { it.second }.thenBy { it.first })
      var idx = 0
      while (assigned > 255 && idx < count * 4) {
        val ti = rems[idx % count].first
        if (qWeights[ti] > 1) {
          qWeights[ti] -= 1
          assigned -= 1
        }
        idx += 1
      }
    }

    val paletteVecBuilder = StringBuilder(40)
    val paletteArray = JSONArray()
    var primaryHex = "#808080"
    var primaryHsvHue = -1.0
    var primaryL = 0.5
    var primaryS = 0.0
    var primaryOkHue = -1.0
    var primaryC = 0.0

    for (i in 0 until 5) {
      if (i < count) {
        val cl = merged[i][0].coerceIn(0.0, 1.0)
        val ca = merged[i][1]
        val cb = merged[i][2]
        val cc = Math.hypot(ca, cb)
        val cw = (merged[i][3] / totalW)
        val lin = oklabToLinearSrgb(cl, ca, cb)
        val sr = linearChannelToSrgb(lin[0])
        val sg = linearChannelToSrgb(lin[1])
        val sb = linearChannelToSrgb(lin[2])
        val hex = String.format(Locale.ROOT, "#%02X%02X%02X", sr, sg, sb)

        val maxC = max(sr, max(sg, sb)) / 255.0
        val minC = min(sr, min(sg, sb)) / 255.0
        val delta = maxC - minC
        var hsvHue = 0.0
        if (delta > 1e-6) {
          hsvHue = when {
            maxC == sr / 255.0 -> 60.0 * ((((sg - sb) / 255.0) / delta) % 6.0)
            maxC == sg / 255.0 -> 60.0 * (((sb - sr) / 255.0) / delta + 2.0)
            else -> 60.0 * (((sr - sg) / 255.0) / delta + 4.0)
          }
          if (hsvHue < 0.0) hsvHue += 360.0
        }
        hsvHue = normalizeHueDeg(hsvHue)
        val okHue = if (cc < 1e-6) 0.0 else normalizeHueDeg(Math.toDegrees(Math.atan2(cb, ca)))
        val relS = oklabToRelativeSaturation(cl, ca, cb)
        val mono = cc < 0.032 || cl < 0.08 || cl > 0.96
        val bucket = resolveHueBucketFromColor(hsvHue, cl, cc)

        val qL = (cl * 255.0).roundToInt().coerceIn(0, 255)
        val qA = quantizeOklabAb(ca)
        val qB = quantizeOklabAb(cb)
        paletteVecBuilder.append(String.format(Locale.ROOT, "%02X%02X%02X%02X", qL, qA, qB, qWeights[i]))

        val obj = JSONObject()
        obj.put("hex", hex)
        obj.put("l", (cl * 10000.0).roundToInt() / 10000.0)
        obj.put("a", (ca * 100000.0).roundToInt() / 100000.0)
        obj.put("b", (cb * 100000.0).roundToInt() / 100000.0)
        obj.put("c", (cc * 10000.0).roundToInt() / 10000.0)
        obj.put("s", (relS * 10000.0).roundToInt() / 10000.0)
        obj.put("okHue", if (mono) -1.0 else (okHue * 100.0).roundToInt() / 100.0)
        obj.put("hsvHue", if (mono) -1 else hsvHue.roundToInt() % 360)
        obj.put("hueBucket", bucket)
        obj.put("weight", (cw * 10000.0).roundToInt() / 10000.0)
        paletteArray.put(obj)

        if (i == 0) {
          primaryHex = hex
          primaryHsvHue = if (mono) -1.0 else (hsvHue.roundToInt() % 360).toDouble()
          primaryL = (cl * 10000.0).roundToInt() / 10000.0
          primaryS = (relS * 10000.0).roundToInt() / 10000.0
          primaryOkHue = if (mono) -1.0 else (okHue * 100.0).roundToInt() / 100.0
          primaryC = cc
        }
      } else {
        paletteVecBuilder.append("00000000")
      }
    }

    val chromaticRatio = chromaticPixels.toDouble() / max(1, totalValidCount)
    val forceMono = (primaryC < 0.032 || primaryL < 0.08 || primaryL > 0.96) && chromaticRatio < 0.04

    return NativeOklabColorResult(
      dominantHex = primaryHex,
      dominantHue = if (forceMono || primaryHsvHue < 0.0) -1.0 else primaryHsvHue,
      dominantL = primaryL,
      dominantS = primaryS,
      dominantOkHue = if (forceMono || primaryOkHue < 0.0) -1.0 else primaryOkHue,
      paletteVec = paletteVecBuilder.toString(),
      paletteJson = paletteArray.toString(),
    )
  }

  private val dctCosTable: DoubleArray by lazy {
    val table = DoubleArray(8 * 32)
    for (k in 0 until 8) {
      val scale = if (k == 0) sqrt(1.0 / 32.0) else sqrt(2.0 / 32.0)
      for (n in 0 until 32) {
        table[k * 32 + n] = scale * cos(((2 * n + 1) * k * Math.PI) / 64.0)
      }
    }
    table
  }

  private fun extractSpatialDescriptorsFrom32(pixels32: IntArray, includeStructural: Boolean): NativeSpatialDescriptors {
    val cldLBuilder = StringBuilder(32)
    val cldAbBuilder = StringBuilder(64)
    val labTmp = DoubleArray(3)

    for (cy in 0 until 4) {
      for (cx in 0 until 4) {
        var sumL = 0.0; var sumA = 0.0; var sumB = 0.0; var cnt = 0
        val yStart = cy * 8
        val xStart = cx * 8
        for (y in yStart until yStart + 8) {
          for (x in xStart until xStart + 8) {
            val px = pixels32[y * 32 + x]
            val alpha = (px ushr 24) and 0xff
            if (alpha < 28) continue
            srgbPixelToOklab((px ushr 16) and 0xff, (px ushr 8) and 0xff, px and 0xff, labTmp)
            sumL += labTmp[0]; sumA += labTmp[1]; sumB += labTmp[2]
            cnt += 1
          }
        }
        if (cnt == 0) {
          cldLBuilder.append("80")
          cldAbBuilder.append("8080")
        } else {
          val qL = ((sumL / cnt) * 255.0).roundToInt().coerceIn(0, 255)
          val qA = quantizeOklabAb(sumA / cnt)
          val qB = quantizeOklabAb(sumB / cnt)
          cldLBuilder.append(String.format(Locale.ROOT, "%02x", qL))
          cldAbBuilder.append(String.format(Locale.ROOT, "%02x%02x", qA, qB))
        }
      }
    }

    if (!includeStructural) {
      return NativeSpatialDescriptors("", "", cldLBuilder.toString(), cldAbBuilder.toString(), "")
    }

    val gray32 = DoubleArray(32 * 32)
    for (i in 0 until 32 * 32) {
      val px = pixels32[i]
      val r = (px ushr 16) and 0xff
      val g = (px ushr 8) and 0xff
      val b = px and 0xff
      gray32[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
    }

    val rowDct = DoubleArray(32 * 8)
    for (y in 0 until 32) {
      val rowOff = y * 32
      for (u in 0 until 8) {
        val cosOff = u * 32
        var sum = 0.0
        for (x in 0 until 32) {
          sum += gray32[rowOff + x] * dctCosTable[cosOff + x]
        }
        rowDct[y * 8 + u] = sum
      }
    }

    val ac = DoubleArray(63)
    val acFlip = DoubleArray(63)
    var acIdx = 0
    for (v in 0 until 8) {
      val cosOff = v * 32
      for (u in 0 until 8) {
        if (v == 0 && u == 0) continue
        var coeff = 0.0
        for (y in 0 until 32) {
          coeff += rowDct[y * 8 + u] * dctCosTable[cosOff + y]
        }
        val cleanCoeff = if (abs(coeff) < 1e-7) 0.0 else coeff
        ac[acIdx] = cleanCoeff
        acFlip[acIdx] = if ((u and 1) == 1) -cleanCoeff else cleanCoeff
        acIdx += 1
      }
    }

    fun encode63(arr: DoubleArray): String {
      val sorted = arr.copyOf()
      sorted.sort()
      val median = sorted[31]
      var lo = 0L
      var hi = 0L
      for (k in 0 until 63) {
        if (arr[k] > median) {
          if (k < 32) lo = lo or (1L shl k) else hi = hi or (1L shl (k - 32))
        }
      }
      return String.format(Locale.ROOT, "%08x%08x", hi and 0xffffffffL, lo and 0xffffffffL)
    }

    val ehdBuilder = StringBuilder(16)
    for (cy in 0 until 4) {
      for (cx in 0 until 4) {
        var sumH = 0.0; var sumV = 0.0; var sum45 = 0.0; var sum135 = 0.0; var samples = 0
        val yStart = cy * 8
        val xStart = cx * 8
        val yEnd = min(31, yStart + 8)
        val xEnd = min(31, xStart + 8)
        for (y in yStart until yEnd) {
          for (x in xStart until xEnd) {
            val p00 = gray32[y * 32 + x]
            val p01 = gray32[y * 32 + (x + 1)]
            val p10 = gray32[(y + 1) * 32 + x]
            val p11 = gray32[(y + 1) * 32 + (x + 1)]
            sumH += abs((p00 + p01) - (p10 + p11))
            sumV += abs((p00 + p10) - (p01 + p11))
            sum45 += 1.4142135623730951 * abs(p01 - p10)
            sum135 += 1.4142135623730951 * abs(p00 - p11)
            samples += 1
          }
        }
        if (samples == 0) {
          ehdBuilder.append('0')
        } else {
          val avgH = sumH / (2.0 * samples)
          val avgV = sumV / (2.0 * samples)
          val avg45 = sum45 / (2.0 * samples)
          val avg135 = sum135 / (2.0 * samples)
          val maxEdge = max(max(avgH, avgV), max(avg45, avg135))
          when {
            maxEdge < 0.055 -> ehdBuilder.append('0')
            maxEdge == avgH -> ehdBuilder.append('1')
            maxEdge == avgV -> ehdBuilder.append('2')
            maxEdge == avg45 -> ehdBuilder.append('3')
            else -> ehdBuilder.append('4')
          }
        }
      }
    }

    return NativeSpatialDescriptors(
      pHash = encode63(ac),
      pHashFlip = encode63(acFlip),
      cldL = cldLBuilder.toString(),
      cldAb = cldAbBuilder.toString(),
      miniEhd = ehdBuilder.toString(),
    )
  }

  @ReactMethod
  fun computeImageDHash(sourceUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_DHASH_FAILED") {
      val uri = Uri.parse(sourceUri)
      val bitmap = decodeSampledStreamBitmap(uri, 256)
        ?: throw IllegalArgumentException("Unable to decode image for visual hash.")
      var scaled: Bitmap? = null
      val hashStr = try {
        val target = Bitmap.createScaledBitmap(bitmap, 9, 8, true)
        scaled = target
        var hash = 0UL
        for (y in 0 until 8) {
          for (x in 0 until 8) {
            val left = gray(target.getPixel(x, y))
            val right = gray(target.getPixel(x + 1, y))
            if (left > right) {
              hash = hash or (1UL shl (y * 8 + x))
            }
          }
        }
        hash.toString(16).padStart(16, '0')
      } finally {
        if (scaled != null && scaled !== bitmap) {
          scaled.recycle()
        }
        bitmap.recycle()
      }
      promise.resolve(hashStr)
    }
  }

  @ReactMethod
  fun getInitialExternalOpen(promise: Promise) {
    try {
      val intent = reactApplicationContext.currentActivity?.intent
      promise.resolve(intentToExternalOpen(intent))
    } catch (error: Exception) {
      promise.reject("PIXORY_EXTERNAL_OPEN_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun getInitialShareIntent(promise: Promise) {
    try {
      val intent = reactApplicationContext.currentActivity?.intent
      promise.resolve(intentToShareIntent(intent))
    } catch (error: Exception) {
      promise.reject("PIXORY_SHARE_INTENT_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun finishShareActivity(promise: Promise) {
    try {
      reactApplicationContext.currentActivity?.finish()
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("PIXORY_SHARE_FINISH_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun setPersonalRecentsBlurEnabled(enabled: Boolean, promise: Promise) {
    MainActivity.sPersonalRecentsBlurEnabled = enabled
    val activity = reactApplicationContext.currentActivity as? MainActivity
    activity?.setPersonalRecentsBlurEnabled(enabled)
    promise.resolve(true)
  }

  @ReactMethod
  fun enrollBiometricKey(promise: Promise) {
    val activity = reactApplicationContext.currentActivity as? FragmentActivity
    if (activity == null) {
      promise.reject("BIOMETRIC_NO_ACTIVITY", "当前页面无法启动生物识别验证。")
      return
    }
    val biometricManager = BiometricManager.from(reactContext)
    val canAuth = biometricManager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
    if (canAuth == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
      promise.reject("BIOMETRIC_NONE_ENROLLED", "请先在手机系统设置中录入指纹。")
      return
    }
    if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
      promise.reject("BIOMETRIC_UNAVAILABLE", "当前设备不支持强生物识别安全绑定。")
      return
    }

    val cipher: Cipher
    try {
      val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE_PROVIDER).apply { load(null) }
      if (keyStore.containsAlias(BIOMETRIC_KEY_ALIAS)) {
        keyStore.deleteEntry(BIOMETRIC_KEY_ALIAS)
      }
      val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE_PROVIDER)
      val builder = KeyGenParameterSpec.Builder(
        BIOMETRIC_KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_CBC)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_PKCS7)
        .setUserAuthenticationRequired(true)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        builder.setInvalidatedByBiometricEnrollment(true)
      }
      keyGenerator.init(builder.build())
      val secretKey = keyGenerator.generateKey()
      cipher = Cipher.getInstance("${KeyProperties.KEY_ALGORITHM_AES}/${KeyProperties.BLOCK_MODE_CBC}/${KeyProperties.ENCRYPTION_PADDING_PKCS7}")
      cipher.init(Cipher.ENCRYPT_MODE, secretKey)
    } catch (error: Exception) {
      deleteBiometricKeyAliasQuietly()
      promise.reject("BIOMETRIC_KEY_CREATE_FAILED", error.message ?: "无法创建安全生物识别密钥。", error)
      return
    }

    reactContext.runOnUiQueueThread {
      val settled = AtomicBoolean(false)
      val callback = object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          if (!settled.compareAndSet(false, true)) return
          try {
            result.cryptoObject?.cipher?.doFinal("pixory_bind".toByteArray(Charsets.UTF_8))
            promise.resolve(true)
          } catch (error: Exception) {
            deleteBiometricKeyAliasQuietly()
            promise.reject("BIOMETRIC_BIND_FAILED", error.message ?: "生物识别密钥校验失败。", error)
          }
        }

        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
          if (!settled.compareAndSet(false, true)) return
          deleteBiometricKeyAliasQuietly()
          if (
            errorCode == BiometricPrompt.ERROR_USER_CANCELED ||
            errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
            errorCode == BiometricPrompt.ERROR_CANCELED
          ) {
            promise.reject("BIOMETRIC_CANCELLED", "已取消指纹验证。")
          } else {
            promise.reject("BIOMETRIC_ERROR", errString.toString().ifBlank { "指纹验证失败。" })
          }
        }
      }
      try {
        val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(reactContext), callback)
        val promptInfo = BiometricPrompt.PromptInfo.Builder()
          .setTitle("验证指纹以开启隐私解锁")
          .setSubtitle("若手机系统后续新增指纹，此授权将自动失效")
          .setNegativeButtonText("取消")
          .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
          .build()
        prompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(cipher))
      } catch (error: Exception) {
        if (settled.compareAndSet(false, true)) {
          deleteBiometricKeyAliasQuietly()
          promise.reject("BIOMETRIC_PROMPT_FAILED", error.message ?: "无法拉起指纹验证弹窗。", error)
        }
      }
    }
  }

  @ReactMethod
  fun verifyBiometricKey(promptTitle: String, promise: Promise) {
    val activity = reactApplicationContext.currentActivity as? FragmentActivity
    if (activity == null) {
      promise.reject("BIOMETRIC_NO_ACTIVITY", "当前页面无法启动生物识别验证。")
      return
    }
    val cipher: Cipher
    try {
      val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE_PROVIDER).apply { load(null) }
      val secretKey = keyStore.getKey(BIOMETRIC_KEY_ALIAS, null) as? SecretKey
      if (secretKey == null) {
        promise.reject("BIOMETRIC_KEY_MISSING", "尚未绑定生物识别密钥，请用隐私密码解锁后重新开启指纹解锁。")
        return
      }
      cipher = Cipher.getInstance("${KeyProperties.KEY_ALGORITHM_AES}/${KeyProperties.BLOCK_MODE_CBC}/${KeyProperties.ENCRYPTION_PADDING_PKCS7}")
      cipher.init(Cipher.ENCRYPT_MODE, secretKey)
    } catch (error: KeyPermanentlyInvalidatedException) {
      deleteBiometricKeyAliasQuietly()
      promise.reject("BIOMETRIC_ENROLLMENT_CHANGED", "检测到系统生物识别信息已变更，请先输入隐私密码重新验证。", error)
      return
    } catch (error: Exception) {
      promise.reject("BIOMETRIC_KEY_INVALID", error.message ?: "生物识别密钥校验失败。", error)
      return
    }

    reactContext.runOnUiQueueThread {
      val settled = AtomicBoolean(false)
      val callback = object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          if (!settled.compareAndSet(false, true)) return
          try {
            result.cryptoObject?.cipher?.doFinal("pixory_auth".toByteArray(Charsets.UTF_8))
            promise.resolve(true)
          } catch (error: Exception) {
            promise.reject("BIOMETRIC_AUTH_FAILED", error.message ?: "指纹验证未通过。", error)
          }
        }

        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
          if (!settled.compareAndSet(false, true)) return
          when (errorCode) {
            BiometricPrompt.ERROR_USER_CANCELED,
            BiometricPrompt.ERROR_NEGATIVE_BUTTON,
            BiometricPrompt.ERROR_CANCELED -> {
              promise.reject("BIOMETRIC_CANCELLED", "已取消指纹验证。")
            }
            BiometricPrompt.ERROR_LOCKOUT,
            BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> {
              promise.reject("BIOMETRIC_LOCKOUT", "系统指纹失败次数过多，请改用隐私密码解锁。")
            }
            else -> {
              promise.reject("BIOMETRIC_ERROR", errString.toString().ifBlank { "指纹验证失败。" })
            }
          }
        }
      }
      try {
        val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(reactContext), callback)
        val safeTitle = promptTitle.trim().ifEmpty { "验证指纹进入隐私空间" }
        val promptInfo = BiometricPrompt.PromptInfo.Builder()
          .setTitle(safeTitle)
          .setNegativeButtonText("使用密码")
          .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
          .build()
        prompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(cipher))
      } catch (error: Exception) {
        if (settled.compareAndSet(false, true)) {
          promise.reject("BIOMETRIC_PROMPT_FAILED", error.message ?: "无法拉起指纹验证弹窗。", error)
        }
      }
    }
  }

  private fun deleteBiometricKeyAliasQuietly() {
    try {
      val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE_PROVIDER).apply { load(null) }
      if (keyStore.containsAlias(BIOMETRIC_KEY_ALIAS)) {
        keyStore.deleteEntry(BIOMETRIC_KEY_ALIAS)
      }
    } catch (_: Exception) {}
  }

  @ReactMethod
  fun getManageMediaPermissionStatus(promise: Promise) {
    val supported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val granted = if (supported) {
      try {
        MediaStore.canManageMedia(reactContext)
      } catch (_: Exception) {
        false
      }
    } else {
      false
    }
    promise.resolve(Arguments.createMap().apply {
      putBoolean("supported", supported)
      putBoolean("granted", granted)
      putInt("apiLevel", Build.VERSION.SDK_INT)
    })
  }

  @ReactMethod
  fun requestManageMediaPermission(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      promise.resolve(false)
      return
    }
    try {
      val intent = Intent(
        Settings.ACTION_REQUEST_MANAGE_MEDIA,
        Uri.parse("package:${reactContext.packageName}")
      )
      val activity = reactApplicationContext.currentActivity
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactContext.startActivity(intent)
      }
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("PIXORY_MANAGE_MEDIA_SETTINGS_FAILED", error.message ?: "无法打开媒体管理权限页面。", error)
    }
  }

  @ReactMethod
  fun deleteMediaStoreAssetsSmart(items: ReadableArray, promise: Promise) {
    runOnIo(promise, "PIXORY_MEDIA_DELETE_FAILED") {
      val totalItems = items.size()
      if (totalItems == 0) {
        promise.resolve(Arguments.createMap().apply {
          putInt("deletedCount", 0)
          putInt("failedCount", 0)
          putString("mode", "none")
        })
        return@runOnIo
      }

      val resolvedUris = LinkedHashSet<Uri>()
      for (index in 0 until totalItems) {
        val item = items.getMap(index) ?: continue
        val assetId = if (item.hasKey("assetId") && !item.isNull("assetId")) item.getString("assetId") else null
        val sourceUri = if (item.hasKey("sourceUri") && !item.isNull("sourceUri")) item.getString("sourceUri") else null
        val importedFileUri = if (item.hasKey("importedFileUri") && !item.isNull("importedFileUri")) item.getString("importedFileUri") else null
        val originalFilename = if (item.hasKey("originalFilename") && !item.isNull("originalFilename")) item.getString("originalFilename") else null
        val fileSize = if (item.hasKey("fileSize") && !item.isNull("fileSize")) item.getDouble("fileSize").toLong() else -1L
        val mediaType = if (item.hasKey("mediaType") && !item.isNull("mediaType")) item.getString("mediaType") else null

        resolveTypedMediaStoreUri(assetId, sourceUri, importedFileUri, originalFilename, fileSize, mediaType)?.let {
          resolvedUris.add(it)
        }
      }

      if (resolvedUris.isEmpty()) {
        promise.resolve(Arguments.createMap().apply {
          putInt("deletedCount", 0)
          putInt("failedCount", totalItems)
          putString("mode", "none")
        })
        return@runOnIo
      }

      val resolver = reactApplicationContext.contentResolver
      val canSilentManage = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && MediaStore.canManageMedia(reactContext)
      if (canSilentManage || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        var deletedCount = 0
        val remainingForConfirmation = mutableListOf<Uri>()
        for (uri in resolvedUris) {
          try {
            val rows = resolver.delete(uri, null, null)
            if (rows > 0) {
              deletedCount += 1
            } else {
              remainingForConfirmation.add(uri)
            }
          } catch (_: Exception) {
            remainingForConfirmation.add(uri)
          }
        }
        if (remainingForConfirmation.isEmpty() || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
          promise.resolve(Arguments.createMap().apply {
            putInt("deletedCount", deletedCount)
            putInt("failedCount", (totalItems - deletedCount).coerceAtLeast(0))
            putString("mode", if (canSilentManage) "silent" else "legacy")
          })
          return@runOnIo
        }

        val activity = reactApplicationContext.currentActivity
        if (activity == null || smartMediaDeletePromise != null) {
          promise.resolve(Arguments.createMap().apply {
            putInt("deletedCount", deletedCount)
            putInt("failedCount", (totalItems - deletedCount).coerceAtLeast(0))
            putString("mode", "silent")
          })
          return@runOnIo
        }

        val request = MediaStore.createDeleteRequest(resolver, remainingForConfirmation)
        smartMediaDeletePromise = promise
        smartMediaDeleteRequestedCount = remainingForConfirmation.size
        smartMediaDeleteAlreadyDeletedCount = deletedCount
        smartMediaDeleteTotalItems = totalItems
        reactContext.runOnUiQueueThread {
          try {
            activity.startIntentSenderForResult(
              request.intentSender,
              SMART_MEDIA_DELETE_REQUEST_CODE,
              null,
              0,
              0,
              0
            )
          } catch (error: Exception) {
            smartMediaDeletePromise = null
            promise.resolve(Arguments.createMap().apply {
              putInt("deletedCount", deletedCount)
              putInt("failedCount", (totalItems - deletedCount).coerceAtLeast(0))
              putString("mode", "silent")
            })
          }
        }
        return@runOnIo
      }

      val activity = reactApplicationContext.currentActivity
      if (activity == null) {
        promise.reject("PIXORY_MEDIA_DELETE_NO_ACTIVITY", "当前页面无法请求删除确认。")
        return@runOnIo
      }
      if (smartMediaDeletePromise != null) {
        promise.reject("PIXORY_MEDIA_DELETE_BUSY", "删除确认正在进行中。")
        return@runOnIo
      }

      val uriList = resolvedUris.toList()
      val request = MediaStore.createDeleteRequest(resolver, uriList)
      smartMediaDeletePromise = promise
      smartMediaDeleteRequestedCount = uriList.size
      smartMediaDeleteAlreadyDeletedCount = 0
      smartMediaDeleteTotalItems = totalItems
      reactContext.runOnUiQueueThread {
        try {
          activity.startIntentSenderForResult(
            request.intentSender,
            SMART_MEDIA_DELETE_REQUEST_CODE,
            null,
            0,
            0,
            0
          )
        } catch (error: Exception) {
          smartMediaDeletePromise = null
          promise.reject("PIXORY_MEDIA_DELETE_FAILED", error.message, error)
        }
      }
    }
  }

  private fun resolveTypedMediaStoreUri(
    assetId: String?,
    sourceUri: String?,
    importedFileUri: String?,
    originalFilename: String?,
    fileSize: Long,
    mediaType: String?
  ): Uri? {
    val resolver = reactApplicationContext.contentResolver
    val collections = if (mediaType == "video") {
      listOf(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, MediaStore.Images.Media.EXTERNAL_CONTENT_URI)
    } else {
      listOf(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
    }

    val cleanAssetId = assetId?.trim().orEmpty()
    if (cleanAssetId.isNotEmpty()) {
      if (cleanAssetId.startsWith("content://")) {
        val parsed = Uri.parse(cleanAssetId)
        if (!cleanAssetId.contains("/files/") && mediaRowExists(resolver, parsed)) {
          return parsed
        }
        val tailId = parsed.lastPathSegment?.toLongOrNull()
        if (tailId != null) {
          for (col in collections) {
            val candidate = ContentUris.withAppendedId(col, tailId)
            if (mediaRowExists(resolver, candidate)) return candidate
          }
        }
      } else {
        val mediaId = cleanAssetId.toLongOrNull()
        if (mediaId != null) {
          for (col in collections) {
            val candidate = ContentUris.withAppendedId(col, mediaId)
            if (mediaRowExists(resolver, candidate)) return candidate
          }
        }
      }
    }

    val cleanSourceUri = sourceUri?.trim().orEmpty()
    if (cleanSourceUri.startsWith("content://")) {
      val parsedSource = Uri.parse(cleanSourceUri)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        try {
          val mediaUri = MediaStore.getMediaUri(reactContext, parsedSource)
          if (mediaUri != null && mediaRowExists(resolver, mediaUri)) {
            return mediaUri
          }
        } catch (_: Exception) {}
      }
      val authority = parsedSource.authority.orEmpty()
      if (authority == "media" || authority.contains("media")) {
        val tailId = parsedSource.lastPathSegment?.toLongOrNull()
        if (tailId != null) {
          for (col in collections) {
            val candidate = ContentUris.withAppendedId(col, tailId)
            if (mediaRowExists(resolver, candidate)) return candidate
          }
        }
      }
    }

    val cleanImportedUri = importedFileUri?.trim().orEmpty()
    if (cleanImportedUri.isNotEmpty()) {
      val localFile = try {
        fileFromUri(cleanImportedUri)
      } catch (_: Exception) {
        null
      }
      if (localFile != null && localFile.exists() && localFile.isFile) {
        val targetSize = localFile.length()
        if (targetSize > 0L) {
          val targetPrefixHash = computePrefixSha256(FileInputStream(localFile), 256 * 1024)
          val candidateNames = LinkedHashSet<String>().apply {
            originalFilename?.trim()?.takeIf { it.isNotEmpty() }?.let { add(it) }
            if (cleanSourceUri.startsWith("content://")) {
              resolveDisplayName(Uri.parse(cleanSourceUri))?.trim()?.takeIf { it.isNotEmpty() }?.let { add(it) }
            }
          }
          for (col in collections) {
            val matched = findMatchingMediaStoreUri(resolver, col, targetSize, candidateNames, targetPrefixHash)
            if (matched != null) return matched
          }
        }
      }
    } else if (fileSize > 0L && !originalFilename.isNullOrBlank()) {
      return null
    }
    return null
  }

  private fun mediaRowExists(resolver: ContentResolver, uri: Uri): Boolean {
    return try {
      resolver.query(uri, arrayOf(MediaStore.MediaColumns._ID), null, null, null)?.use { cursor ->
        cursor.moveToFirst()
      } ?: false
    } catch (_: Exception) {
      false
    }
  }

  private fun findMatchingMediaStoreUri(
    resolver: ContentResolver,
    collectionUri: Uri,
    targetSize: Long,
    preferredNames: Set<String>,
    targetPrefixHash: String
  ): Uri? {
    val projection = arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME)
    val selection = "${MediaStore.MediaColumns.SIZE} = ?"
    val selectionArgs = arrayOf(targetSize.toString())
    val candidates = mutableListOf<Pair<Uri, Boolean>>()
    try {
      resolver.query(
        collectionUri,
        projection,
        selection,
        selectionArgs,
        "${MediaStore.MediaColumns.DATE_ADDED} DESC"
      )?.use { cursor ->
        val idIndex = cursor.getColumnIndex(MediaStore.MediaColumns._ID)
        val nameIndex = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
        while (cursor.moveToNext()) {
          if (idIndex < 0) continue
          val id = cursor.getLong(idIndex)
          val displayName = if (nameIndex >= 0) cursor.getString(nameIndex) else null
          val uri = ContentUris.withAppendedId(collectionUri, id)
          val nameMatches = displayName != null && preferredNames.contains(displayName)
          candidates.add(uri to nameMatches)
        }
      }
    } catch (_: Exception) {
      return null
    }

    val ordered = candidates.sortedByDescending { it.second }
    for ((candidateUri, _) in ordered) {
      try {
        resolver.openInputStream(candidateUri)?.use { stream ->
          val candidateHash = computePrefixSha256(stream, 256 * 1024)
          if (candidateHash == targetPrefixHash) {
            return candidateUri
          }
        }
      } catch (_: Exception) {}
    }
    return null
  }

  private fun computePrefixSha256(input: InputStream, maxBytes: Int): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(16 * 1024)
    var remaining = maxBytes
    input.use { stream ->
      while (remaining > 0) {
        val read = stream.read(buffer, 0, minOf(buffer.size, remaining))
        if (read <= 0) break
        digest.update(buffer, 0, read)
        remaining -= read
      }
    }
    return bytesToHex(digest.digest())
  }

  @ReactMethod
  fun deleteMediaStoreAssetsWithConfirmation(assetIds: ReadableArray, promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      promise.reject("PIXORY_MEDIA_DELETE_UNSUPPORTED", "Android 11 及以上才支持系统删除确认。")
      return
    }

    val uris = LinkedHashSet<Uri>()
    // Resolve against Images.Media / Video.Media collections instead of MediaStore.Files
    for (index in 0 until assetIds.size()) {
      val assetId = assetIds.getString(index)?.trim().orEmpty()
      if (assetId.isEmpty()) continue
      val uri = if (assetId.startsWith("content://")) {
        resolveTypedMediaStoreUri(assetId, null, null, null, -1L, null) ?: continue
      } else {
        val mediaId = assetId.toLongOrNull() ?: continue
        resolveTypedMediaStoreUri(mediaId.toString(), null, null, null, -1L, null) ?: continue
      }
      uris.add(uri)
    }

    if (uris.isEmpty()) {
      promise.resolve(false)
      return
    }

    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("PIXORY_MEDIA_DELETE_NO_ACTIVITY", "当前页面无法请求删除确认。")
      return
    }
    if (mediaDeletePromise != null) {
      promise.reject("PIXORY_MEDIA_DELETE_BUSY", "删除确认正在进行中。")
      return
    }

    try {
      val request = MediaStore.createDeleteRequest(reactApplicationContext.contentResolver, uris.toList())
      mediaDeletePromise = promise
      activity.startIntentSenderForResult(
        request.intentSender,
        MEDIA_DELETE_REQUEST_CODE,
        null,
        0,
        0,
        0
      )
    } catch (error: Exception) {
      mediaDeletePromise = null
      promise.reject("PIXORY_MEDIA_DELETE_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun listZipImageEntries(zipUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_ZIP_LIST_FAILED") {
      val zipFile = ZipFile(fileFromUri(zipUri))
      zipFile.use { zip ->
        val entries = Arguments.createArray()
        var count = 0
        var declaredBytes = 0L
        zip.entries().asSequence()
          .filter { !it.isDirectory }
          .filter { isSupportedImageName(it.name) }
          .forEach { entry ->
            count += 1
            if (count > MAX_ZIP_IMAGE_ENTRIES) {
              throw SecurityException("Zip contains too many image entries.")
            }
            if (entry.size > MAX_ZIP_ENTRY_BYTES) {
              throw SecurityException("Zip image entry is too large.")
            }
            if (entry.size > 0) {
              declaredBytes += entry.size
              if (declaredBytes > MAX_ZIP_DECLARED_BYTES) {
                throw SecurityException("Zip declared image size is too large.")
              }
            }
            val item = Arguments.createMap()
            item.putString("name", entry.name)
            item.putDouble("size", entry.size.toDouble())
            entries.pushMap(item)
          }
        promise.resolve(entries)
      }
    }
  }

  @ReactMethod
  fun listZipEntries(zipUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_ZIP_LIST_FAILED") {
      val zipFile = ZipFile(fileFromUri(zipUri))
      zipFile.use { zip ->
        val entries = Arguments.createArray()
        var count = 0
        var declaredBytes = 0L
        zip.entries().asSequence()
          .filter { !it.isDirectory }
          .forEach { entry ->
            count += 1
            if (count > MAX_ZIP_IMAGE_ENTRIES) {
              throw SecurityException("Zip contains too many entries.")
            }
            if (entry.size > MAX_ZIP_ENTRY_BYTES) {
              throw SecurityException("Zip entry is too large.")
            }
            if (entry.size > 0) {
              declaredBytes += entry.size
              if (declaredBytes > MAX_ZIP_DECLARED_BYTES) {
                throw SecurityException("Zip declared size is too large.")
              }
            }
            val item = Arguments.createMap()
            item.putString("name", entry.name)
            item.putDouble("size", entry.size.toDouble())
            entries.pushMap(item)
          }
        promise.resolve(entries)
      }
    }
  }

  @ReactMethod
  fun extractZipEntryToTemp(zipUri: String, entryName: String, destinationUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_ZIP_EXTRACT_FAILED") {
      val destination = fileFromUri(destinationUri)
      destination.parentFile?.mkdirs()
      ZipFile(fileFromUri(zipUri)).use { zip ->
        val entry = zip.getEntry(entryName) ?: throw IllegalArgumentException("Zip entry not found.")
        if (entry.isDirectory) {
          throw IllegalArgumentException("Zip entry is a directory.")
        }
        if (entry.size > MAX_ZIP_ENTRY_BYTES) {
          throw SecurityException("Zip image entry is too large.")
        }
        val canonicalParent = destination.parentFile!!.canonicalPath
        val canonicalDestination = destination.canonicalPath
        if (!canonicalDestination.startsWith(canonicalParent)) {
          throw SecurityException("Unsafe zip extraction path.")
        }
        zip.getInputStream(entry).use { input ->
          FileOutputStream(destination).use { output ->
            copyStream(input, output, null, entry.size, MAX_ZIP_ENTRY_BYTES)
          }
        }
      }
      promise.resolve(destination.toURI().toString())
    }
  }

  @ReactMethod
  fun cleanupTempSession(tempDirUri: String, promise: Promise) {
    runOnIo(promise, "PIXORY_TEMP_CLEANUP_FAILED") {
      val file = fileFromUri(tempDirUri)
      if (file.exists()) {
        file.deleteRecursively()
      }
      promise.resolve(true)
    }
  }

  @ReactMethod
  fun scheduleDiaryAlarm(triggerAtMs: Double, jobId: String, promise: Promise) {
    val safeJobId = jobId.trim()
    if (safeJobId.isEmpty()) {
      promise.reject("PIXORY_DIARY_ALARM_INVALID", "日记任务标识不能为空。")
      return
    }
    val triggerAt = triggerAtMs.toLong()
    if (triggerAt <= System.currentTimeMillis()) {
      promise.reject("PIXORY_DIARY_ALARM_PAST", "日记提醒时间已过去。")
      return
    }
    val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pendingIntent = diaryAlarmPendingIntent(safeJobId)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
        promise.resolve("inexact")
        return
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
      } else {
        alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
      }
      promise.resolve("exact")
    } catch (error: Exception) {
      promise.reject("PIXORY_DIARY_ALARM_FAILED", error.message ?: "日记提醒安排失败。", error)
    }
  }

  @ReactMethod
  fun cancelDiaryAlarm(jobId: String, promise: Promise) {
    val safeJobId = jobId.trim()
    if (safeJobId.isEmpty()) {
      promise.resolve(false)
      return
    }
    try {
      val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      val pendingIntent = diaryAlarmPendingIntent(safeJobId)
      alarmManager.cancel(pendingIntent)
      pendingIntent.cancel()
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("PIXORY_DIARY_ALARM_CANCEL_FAILED", error.message ?: "日记提醒取消失败。", error)
    }
  }

  @ReactMethod
  fun canScheduleExactDiaryAlarm(promise: Promise) {
    val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    promise.resolve(Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms())
  }

  @ReactMethod
  fun openDiaryExactAlarmSettings(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      promise.resolve(false)
      return
    }
    val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    if (alarmManager.canScheduleExactAlarms()) {
      promise.resolve(false)
      return
    }
    val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
      data = Uri.parse("package:${reactContext.packageName}")
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    try {
      reactContext.currentActivity?.startActivity(intent) ?: reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("PIXORY_DIARY_ALARM_SETTINGS_FAILED", error.message ?: "无法打开日记提醒设置。", error)
    }
  }

  @ReactMethod
  fun addListener(eventName: String) = Unit

  @ReactMethod
  fun removeListeners(count: Int) = Unit

  private fun intentToExternalOpen(intent: Intent?) = Arguments.createMap().apply {
    if (intent == null) {
      putBoolean("hasOpen", false)
      return@apply
    }
    putString("action", intent.action)
    val uri = extractSingleIntentUri(intent)
    putBoolean("hasOpen", uri != null)
    if (uri != null) {
      putString("uri", uri.toString())
      putString("mimeType", intent.type ?: resolveMimeType(uri))
      putString("name", resolveDisplayName(uri))
      putDouble("fileSize", resolveSize(uri).toDouble())
    }
  }

  private fun intentToShareIntent(intent: Intent?) = Arguments.createMap().apply {
    val items = Arguments.createArray()
    if (!isShareIntent(intent)) {
      putBoolean("hasShare", false)
      putString("action", intent?.action)
      putArray("items", items)
      return@apply
    }

    val uris = extractShareUris(intent!!)

    for (uri in uris) {
      val mimeType = reactContext.contentResolver.getType(uri) ?: intent.type ?: resolveMimeType(uri)
      val item = Arguments.createMap()
      item.putString("uri", uri.toString())
      item.putString("mimeType", mimeType)
      item.putString("name", resolveDisplayName(uri) ?: uri.lastPathSegment)
      item.putDouble("size", resolveSize(uri).toDouble())
      items.pushMap(item)
    }

    putBoolean("hasShare", uris.isNotEmpty())
    putString("action", intent.action)
    putString("mimeType", intent.type)
    putArray("items", items)
  }

  private fun emitIntentReceived(intent: Intent?) {
    if (!reactContext.hasActiveReactInstance()) {
      return
    }
    val payload = Arguments.createMap()
    when {
      isShareIntent(intent) -> {
        payload.putString("kind", "share")
        payload.putMap("shareIntent", intentToShareIntent(intent))
      }
      isExternalOpenIntent(intent) -> {
        payload.putString("kind", "externalOpen")
        payload.putMap("externalOpen", intentToExternalOpen(intent))
      }
      else -> {
        payload.putString("kind", "unknown")
      }
    }
    reactContext.runOnJSQueueThread {
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("PixoryMediaIntentReceived", payload)
    }
  }

  private fun diaryAlarmPendingIntent(jobId: String): PendingIntent {
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    val intent = Intent(reactContext, DiaryAlarmReceiver::class.java).apply {
      action = DiaryAlarmReceiver.ACTION_DIARY_ALARM
      data = Uri.parse("pixory://diary-alarm/${Uri.encode(jobId)}")
      putExtra(DiaryAlarmReceiver.EXTRA_JOB_ID, jobId)
    }
    return PendingIntent.getBroadcast(reactContext, jobId.hashCode(), intent, flags)
  }

  private fun sendCopyProgress(taskId: String, copiedBytes: Long, totalBytes: Long) {
    val payload = Arguments.createMap()
    payload.putString("taskId", taskId)
    payload.putDouble("copiedBytes", copiedBytes.toDouble())
    payload.putDouble("totalBytes", totalBytes.toDouble())
    reactContext.runOnJSQueueThread {
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("PixoryMediaCopyProgress", payload)
    }
  }

  private fun runOnIo(promise: Promise, code: String, block: () -> Unit) {
    ioExecutor.execute {
      try {
        block()
      } catch (error: Throwable) {
        promise.reject(code, error.message ?: error.javaClass.simpleName, error)
      }
    }
  }

  private fun copyStream(
    input: InputStream,
    output: OutputStream,
    taskId: String?,
    totalBytes: Long,
    maxBytes: Long = Long.MAX_VALUE
  ): Long {
    val buffer = ByteArray(STREAM_BUFFER_SIZE)
    var copiedBytes = 0L
    var lastEventAt = 0L
    while (true) {
      val read = input.read(buffer)
      if (read < 0) break
      copiedBytes += read.toLong()
      if (copiedBytes > maxBytes) {
        throw SecurityException("Output exceeds Pixory safety limit.")
      }
      output.write(buffer, 0, read)
      val now = System.currentTimeMillis()
      if (taskId != null && now - lastEventAt > PROGRESS_EVENT_INTERVAL_MS) {
        sendCopyProgress(taskId, copiedBytes, totalBytes)
        lastEventAt = now
      }
    }
    output.flush()
    if (taskId != null) {
      sendCopyProgress(taskId, copiedBytes, totalBytes)
    }
    return copiedBytes
  }

  private fun ensureEnoughSpace(destination: File, totalBytes: Long) {
    if (totalBytes <= 0) {
      return
    }
    val parent = destination.parentFile ?: return
    val requiredBytes = totalBytes + MIN_FREE_SPACE_AFTER_COPY
    if (parent.usableSpace < requiredBytes) {
      throw IllegalStateException("Insufficient storage space for this file.")
    }
  }

  private fun toDocumentTreeUri(uri: Uri): Uri {
    return if (DocumentsContract.isTreeUri(uri)) {
      DocumentsContract.buildDocumentUriUsingTree(uri, DocumentsContract.getTreeDocumentId(uri))
    } else {
      uri
    }
  }

  private fun setRetrieverSource(retriever: MediaMetadataRetriever, sourceUri: String) {
    val uri = Uri.parse(sourceUri)
    if (uri.scheme == ContentResolver.SCHEME_CONTENT) {
      retriever.setDataSource(reactContext, uri)
      return
    }
    retriever.setDataSource(fileFromUri(sourceUri).absolutePath)
  }

  private fun metadataInt(retriever: MediaMetadataRetriever, key: Int): Int {
    return retriever.extractMetadata(key)?.toIntOrNull() ?: 0
  }

  private fun metadataLong(retriever: MediaMetadataRetriever, key: Int): Long {
    return retriever.extractMetadata(key)?.toLongOrNull() ?: 0L
  }

  private fun bytesToHex(bytes: ByteArray): String {
    return bytes.joinToString("") { byte -> "%02x".format(byte) }
  }

  private fun gray(color: Int): Int {
    val red = (color shr 16) and 0xff
    val green = (color shr 8) and 0xff
    val blue = color and 0xff
    return (red * 299 + green * 587 + blue * 114) / 1000
  }

  private fun isExternalOpenIntent(intent: Intent?): Boolean {
    return intent?.action == Intent.ACTION_VIEW && extractSingleIntentUri(intent) != null
  }

  private fun isShareIntent(intent: Intent?): Boolean {
    return intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE
  }

  private fun extractSingleIntentUri(intent: Intent): Uri? {
    if (intent.action == Intent.ACTION_VIEW) {
      return intent.data ?: intent.clipData?.getItemAt(0)?.uri
    }
    if (intent.action == Intent.ACTION_SEND) {
      return extractParcelableExtraUri(intent) ?: intent.clipData?.getItemAt(0)?.uri
    }
    return null
  }

  private fun extractShareUris(intent: Intent): ArrayList<Uri> {
    val uris = ArrayList<Uri>()
    when (intent.action) {
      Intent.ACTION_SEND_MULTIPLE -> {
        val extraUris = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
        }
        if (extraUris != null) {
          uris.addAll(extraUris.filterNotNull())
        }
      }
      Intent.ACTION_SEND -> {
        extractParcelableExtraUri(intent)?.let(uris::add)
      }
    }

    val clipData = intent.clipData
    if (clipData != null) {
      for (index in 0 until clipData.itemCount) {
        clipData.getItemAt(index)?.uri?.let { uri ->
          if (!uris.contains(uri)) {
            uris.add(uri)
          }
        }
      }
    }

    return uris
  }

  private fun extractParcelableExtraUri(intent: Intent): Uri? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
    } else {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra(Intent.EXTRA_STREAM)
    }
  }

  private fun openInput(uri: Uri) = when (uri.scheme) {
    ContentResolver.SCHEME_CONTENT -> reactContext.contentResolver.openInputStream(uri)
    ContentResolver.SCHEME_FILE -> FileInputStream(File(uri.path ?: ""))
    null -> FileInputStream(File(uri.toString()))
    else -> reactContext.contentResolver.openInputStream(uri)
  } ?: throw IllegalArgumentException("Unable to open input: $uri")

  private fun openPdfDescriptor(uri: Uri): ParcelFileDescriptor {
    if (uri.scheme == ContentResolver.SCHEME_FILE || uri.scheme == null) {
      return ParcelFileDescriptor.open(fileFromUri(uri.toString()), ParcelFileDescriptor.MODE_READ_ONLY)
    }
    val cacheFile = File(reactContext.cacheDir, "pixory_pdf_render_${System.nanoTime()}.pdf")
    openInput(uri).use { input ->
      FileOutputStream(cacheFile).use { output ->
        input.copyTo(output)
      }
    }
    return ParcelFileDescriptor.open(cacheFile, ParcelFileDescriptor.MODE_READ_ONLY)
  }

  private fun fileFromUri(uriValue: String): File {
    val uri = Uri.parse(uriValue)
    return if (uri.scheme == ContentResolver.SCHEME_FILE) {
      File(uri.path ?: throw IllegalArgumentException("Invalid file uri: $uriValue"))
    } else {
      File(uriValue)
    }
  }

  private fun resolveSize(uri: Uri): Long {
    if (uri.scheme == ContentResolver.SCHEME_CONTENT) {
      reactContext.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        val index = cursor.getColumnIndex(OpenableColumns.SIZE)
        if (index >= 0 && cursor.moveToFirst()) {
          return cursor.getLong(index)
        }
      }
    }
    if (uri.scheme == ContentResolver.SCHEME_FILE || uri.scheme == null) {
      return fileFromUri(uri.toString()).length()
    }
    return -1L
  }

  private fun resolveDisplayName(uri: Uri): String? {
    if (uri.scheme == ContentResolver.SCHEME_CONTENT) {
      reactContext.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (index >= 0 && cursor.moveToFirst()) {
          return cursor.getString(index)
        }
      }
    }
    return uri.lastPathSegment
  }

  private fun resolveMimeType(uri: Uri): String? {
    return reactContext.contentResolver.getType(uri)
      ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(uri.lastPathSegment?.substringAfterLast('.', "")?.lowercase(Locale.ROOT))
  }

  private fun sanitizeAlbumName(albumName: String?): String {
    val prepared = albumName?.trim()?.takeIf { it.isNotEmpty() } ?: "Pixory"
    return prepared.replace(Regex("[\\\\/:*?\"<>|]"), "_").take(48).ifBlank { "Pixory" }
  }

  private fun isSupportedImageName(name: String): Boolean {
    val lower = name.lowercase(Locale.ROOT)
    return lower.endsWith(".jpg") ||
      lower.endsWith(".jpeg") ||
      lower.endsWith(".png") ||
      lower.endsWith(".webp") ||
      lower.endsWith(".gif") ||
      lower.endsWith(".bmp")
  }

  @ReactMethod
  fun setSystemWallpaper(sourceUri: String, target: String, promise: Promise) {
    runOnIo(promise, "PIXORY_WALLPAPER_FAILED") {
      val parsedUri = Uri.parse(sourceUri)
      if (parsedUri.scheme == ContentResolver.SCHEME_FILE || parsedUri.scheme == null) {
        val file = fileFromUri(sourceUri)
        if (!file.exists() || !file.isFile) {
          throw IllegalArgumentException("Wallpaper source file does not exist.")
        }
        val canonicalPath = file.canonicalPath
        val cacheRoot = reactContext.cacheDir.canonicalPath
        val filesRoot = reactContext.filesDir.canonicalPath
        val inAppStorage =
          canonicalPath == cacheRoot ||
          canonicalPath.startsWith(cacheRoot + File.separator) ||
          canonicalPath == filesRoot ||
          canonicalPath.startsWith(filesRoot + File.separator)
        if (!inAppStorage) {
          throw SecurityException("Wallpaper source path must reside inside app storage.")
        }
      }

      val boundsOptions = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      openInput(parsedUri).use { input ->
        BitmapFactory.decodeStream(input, null, boundsOptions)
      }
      val rawMaxEdge = maxOf(boundsOptions.outWidth, boundsOptions.outHeight)
      var sampleSize = 1
      if (rawMaxEdge > 3200) {
        while (rawMaxEdge / (sampleSize * 2) >= 3200) {
          sampleSize *= 2
        }
        if (rawMaxEdge / sampleSize > 3200) {
          sampleSize *= 2
        }
      }

      var bitmap: Bitmap? = null
      try {
        val decodeOptions = BitmapFactory.Options().apply {
          inSampleSize = sampleSize
          inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        bitmap = openInput(parsedUri).use { input ->
          BitmapFactory.decodeStream(input, null, decodeOptions)
        } ?: throw IllegalStateException("Unable to decode wallpaper image.")
        val manager = WallpaperManager.getInstance(reactContext)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          val flags = when (target.lowercase(Locale.ROOT)) {
            "lock" -> WallpaperManager.FLAG_LOCK
            "home" -> WallpaperManager.FLAG_SYSTEM
            else -> WallpaperManager.FLAG_SYSTEM or WallpaperManager.FLAG_LOCK
          }
          manager.setBitmap(bitmap, null, true, flags)
        } else {
          manager.setBitmap(bitmap)
        }
        promise.resolve(true)
      } finally {
        bitmap?.recycle()
      }
    }
  }

  companion object {
    @Volatile
    private var latestInstance: PixoryMediaModule? = null

    @JvmStatic
    fun dispatchIntent(intent: Intent?) {
      latestInstance?.emitIntentReceived(intent)
    }

    private const val STREAM_BUFFER_SIZE = 256 * 1024
    private const val PROGRESS_EVENT_INTERVAL_MS = 180L
    private const val MIN_FREE_SPACE_AFTER_COPY = 64L * 1024L * 1024L
    private const val THUMBNAIL_MAX_SIZE = 720
    private const val MAX_ZIP_IMAGE_ENTRIES = 2000
    private const val MAX_ZIP_ENTRY_BYTES = 256L * 1024L * 1024L
    private const val MAX_ZIP_DECLARED_BYTES = 4L * 1024L * 1024L * 1024L
    private const val MEDIA_DELETE_REQUEST_CODE = 7305
    private const val SMART_MEDIA_DELETE_REQUEST_CODE = 7306
    private const val ANDROID_KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val BIOMETRIC_KEY_ALIAS = "pixory_personal_biometric_v1"
    private const val SPEECH_RECOGNITION_REQUEST_CODE = 7304
  }
}

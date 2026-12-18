package dev.worlt.pulsecredentials

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private class KeystoreCredentials(context: Context) {
  private val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  fun get(serverId: String): String? {
    val encoded = preferences.getString(storageKey(serverId), null) ?: return null
    return try {
      val packed = Base64.decode(encoded, Base64.NO_WRAP)
      require(packed.size > IV_BYTES)
      val iv = packed.copyOfRange(0, IV_BYTES)
      val encrypted = packed.copyOfRange(IV_BYTES, packed.size)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, getKey(), GCMParameterSpec(TAG_BITS, iv))
      String(cipher.doFinal(encrypted), Charsets.UTF_8)
    } catch (_: Exception) {
      // A restored or invalidated value must never be treated as a usable credential.
      preferences.edit().remove(storageKey(serverId)).commit()
      null
    }
  }

  fun set(serverId: String, password: String) {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, getKey())
    val encrypted = cipher.doFinal(password.toByteArray(Charsets.UTF_8))
    val packed = cipher.iv + encrypted
    check(
      preferences.edit()
        .putString(storageKey(serverId), Base64.encodeToString(packed, Base64.NO_WRAP))
        .commit(),
    ) { "Secure credential write failed" }
  }

  fun remove(serverId: String) {
    check(preferences.edit().remove(storageKey(serverId)).commit()) {
      "Secure credential removal failed"
    }
  }

  private fun getKey(): SecretKey {
    val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
    (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
    generator.init(
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true)
        .build(),
    )
    return generator.generateKey()
  }

  private fun storageKey(serverId: String): String = "host:$serverId"

  private companion object {
    const val PREFERENCES = "pulse_secure_credentials_v1"
    const val KEY_ALIAS = "dev.worlt.paseopulse.host-credentials.v1"
    const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val IV_BYTES = 12
    const val TAG_BITS = 128
  }
}

class PulseCredentialsModule : Module() {
  private var credentials: KeystoreCredentials? = null

  override fun definition() = ModuleDefinition {
    Name("PulseCredentials")

    OnCreate {
      val context = appContext.reactContext?.applicationContext
        ?: throw IllegalStateException("Android application context unavailable")
      credentials = KeystoreCredentials(context)
    }

    Function("get") { serverId: String ->
      require(serverId.isNotBlank())
      credentials?.get(serverId) ?: run {
        if (credentials == null) throw IllegalStateException("Secure credential storage unavailable")
        null
      }
    }

    Function("set") { serverId: String, password: String ->
      require(serverId.isNotBlank())
      credentials?.set(serverId, password)
        ?: throw IllegalStateException("Secure credential storage unavailable")
      true
    }

    Function("remove") { serverId: String ->
      require(serverId.isNotBlank())
      credentials?.remove(serverId)
        ?: throw IllegalStateException("Secure credential storage unavailable")
      true
    }
  }
}

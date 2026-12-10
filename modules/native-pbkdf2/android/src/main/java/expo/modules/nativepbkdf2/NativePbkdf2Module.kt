package expo.modules.nativepbkdf2

import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

class NativePbkdf2Module : Module() {
  override fun definition() = ModuleDefinition {
    Name("NativePbkdf2")

    AsyncFunction("pbkdf2Sha512") { passwordBase64: String, saltBase64: String, iterations: Int, keyLengthBytes: Int ->
      try {
        require(iterations >= 1) { "iterations must be at least 1" }
        require(keyLengthBytes >= 1) { "key length must be at least 1" }

        val passwordBytes: ByteArray = Base64.decode(passwordBase64, Base64.NO_WRAP)
        val saltBytes: ByteArray = Base64.decode(saltBase64, Base64.NO_WRAP)
        val mac: Mac = Mac.getInstance("HmacSHA512")
        mac.init(SecretKeySpec(passwordBytes, "HmacSHA512"))

        val blockCount: Int = ((keyLengthBytes.toLong() + 63L) / 64L).toInt()
        val derivedKey: ByteArray = ByteArray(keyLengthBytes)
        val blockCounter: ByteArray = ByteArray(4)
        var outputOffset: Int = 0
        var blockIndex: Int = 1

        while (blockIndex <= blockCount) {
          blockCounter[0] = (blockIndex ushr 24).toByte()
          blockCounter[1] = (blockIndex ushr 16).toByte()
          blockCounter[2] = (blockIndex ushr 8).toByte()
          blockCounter[3] = blockIndex.toByte()
          mac.update(saltBytes)
          mac.update(blockCounter)

          var u: ByteArray = mac.doFinal()
          val xorBlock: ByteArray = u.copyOf()
          var round: Int = 1
          while (round < iterations) {
            u = mac.doFinal(u)
            for (index in 0 until 64) {
              xorBlock[index] = (xorBlock[index].toInt() xor u[index].toInt()).toByte()
            }
            round += 1
          }

          val bytesToCopy: Int = minOf(64, keyLengthBytes - outputOffset)
          System.arraycopy(xorBlock, 0, derivedKey, outputOffset, bytesToCopy)
          outputOffset += bytesToCopy
          blockIndex += 1
        }

        Base64.encodeToString(derivedKey, Base64.NO_WRAP)
      } catch (error: IllegalArgumentException) {
        throw IllegalArgumentException(error.message?.take(80) ?: "Invalid PBKDF2 arguments")
      } catch (error: Exception) {
        throw IllegalStateException("PBKDF2-SHA512 failed")
      }
    }
  }
}

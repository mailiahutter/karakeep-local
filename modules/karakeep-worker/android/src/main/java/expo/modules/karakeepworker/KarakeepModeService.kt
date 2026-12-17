package expo.modules.karakeepworker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.VpnService
import android.os.ParcelFileDescriptor
import android.service.quicksettings.TileService
import android.util.Log
import java.io.FileInputStream

/**
 * « Mode Karakeep » : internet pour Karakeep seulement.
 *
 * Demande du 31 octobre : remplacer le mode avion par un mode qui bloque
 * tout sauf Karakeep, pour que les pages soient lues la nuit sans que le
 * téléphone sonne ou se mette à jour de partout.
 *
 * Aucune application ne peut couper le mode avion, ni le réseau d'une autre
 * application. Mais Android laisse une application devenir le VPN du
 * téléphone, et choisir quelles applications passent par lui : c'est ce que
 * font les pare-feu comme NetGuard. Ici, le « VPN » ne mène nulle part —
 * tout ce qui y entre est jeté — et Karakeep en est exclu, donc garde le
 * réseau normal. Rien ne sort du téléphone, rien n'est inspecté.
 *
 * Les appels et SMS ne passent pas par internet : les appels entrants sont
 * refusés par KarakeepCallScreener, et « Ne pas déranger » (alarmes
 * uniquement) fait taire le reste — voir QuietControl.
 */
class KarakeepModeService : VpnService() {

  private var tun: ParcelFileDescriptor? = null
  private var drain: Thread? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopBlocking()
      stopSelf()
      return START_NOT_STICKY
    }
    if (tun == null) startBlocking()
    return START_STICKY
  }

  override fun onRevoke() {
    // L'utilisateur a coupé le VPN depuis les réglages, ou un autre VPN a
    // pris la place : on s'efface.
    stopBlocking()
    super.onRevoke()
  }

  override fun onDestroy() {
    stopBlocking()
    super.onDestroy()
  }

  /** Les applications de [ON_POWER_APPS] passent-elles en ce moment ? */
  private var powerAppsAllowed = false

  /**
   * Branchement et débranchement : le tunnel est reconstruit pour laisser
   * passer, ou de nouveau bloquer, les applications « sur secteur ».
   */
  private val powerReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
      val plugged = when (intent?.action) {
        Intent.ACTION_POWER_CONNECTED -> true
        Intent.ACTION_POWER_DISCONNECTED -> false
        else -> return
      }
      if (tun != null && plugged != powerAppsAllowed) rebuild(plugged)
    }
  }
  private var powerReceiverRegistered = false

  private fun buildTunnel(allowPowerApps: Boolean): ParcelFileDescriptor? {
    val builder = Builder()
      .setSession("Mode Karakeep")
      .addAddress("10.215.173.1", 32)
      .addAddress("fd00:6b61:7261:6b65::1", 128)
      .addRoute("0.0.0.0", 0)
      .addRoute("::", 0)
      // Karakeep garde son accès normal au réseau.
      .addDisallowedApplication(packageName)
    // Le gestionnaire de téléchargements d'Android télécharge les modèles
    // pour le compte de Karakeep, mais c'est un composant du système, pas
    // Karakeep : le bloquer, c'était bloquer les téléchargements (bug du
    // 1er novembre). Il passe donc lui aussi.
    val exempt = if (allowPowerApps) DOWNLOAD_PROVIDERS + ON_POWER_APPS else DOWNLOAD_PROVIDERS
    for (pkg in exempt) {
      try {
        builder.addDisallowedApplication(pkg)
      } catch (_: Exception) {
        // Absent sur ce téléphone.
      }
    }
    return builder.establish()
  }

  /** Vide la file du tunnel sans rien en faire. */
  private fun startDrain(fd: ParcelFileDescriptor) {
    drain = Thread {
      val input = FileInputStream(fd.fileDescriptor)
      val buffer = ByteArray(32 * 1024)
      try {
        while (!Thread.currentThread().isInterrupted) {
          if (input.read(buffer) < 0) break
        }
      } catch (_: Exception) {
        // Tunnel fermé.
      }
    }.apply { isDaemon = true; start() }
  }

  /**
   * Remplace le tunnel par un nouveau, avec ou sans les applications « sur
   * secteur ». Le nouveau est établi avant de fermer l'ancien : pas un
   * instant où les autres applications retrouveraient internet.
   */
  private fun rebuild(allowPowerApps: Boolean) {
    try {
      val fresh = buildTunnel(allowPowerApps) ?: return
      val old = tun
      drain?.interrupt()
      tun = fresh
      powerAppsAllowed = allowPowerApps
      startDrain(fresh)
      try {
        old?.close()
      } catch (_: Exception) {
      }
      Preferences.addAlarmEvent(
        this,
        if (allowPowerApps) "mode Karakeep : branché, Proton Drive peut synchroniser"
        else "mode Karakeep : débranché, Proton Drive de nouveau coupé",
      )
    } catch (e: Exception) {
      Log.w("KarakeepMode", "Tunnel non reconstruit", e)
    }
  }

  private fun startBlocking() {
    try {
      val charging = Power.isCharging(this)
      tun = buildTunnel(charging)
      powerAppsAllowed = charging
      Preferences.saveModeActive(this, tun != null)
      // Comme le mode avion : appels refusés (voir KarakeepCallScreener) et
      // silence, réveil excepté.
      if (tun != null) QuietControl.enter(this)
      // On vide la file du tunnel sans rien en faire : les paquets des
      // autres applications disparaissent, leurs connexions échouent.
      val fd = tun ?: return
      startDrain(fd)
      if (!powerReceiverRegistered) {
        val filter = IntentFilter().apply {
          addAction(Intent.ACTION_POWER_CONNECTED)
          addAction(Intent.ACTION_POWER_DISCONNECTED)
        }
        // Diffusions du système : l'inscription dynamique les reçoit tant
        // que le service vit, c'est-à-dire tant que le mode est actif.
        if (android.os.Build.VERSION.SDK_INT >= 33) {
          registerReceiver(powerReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
          registerReceiver(powerReceiver, filter)
        }
        powerReceiverRegistered = true
      }
      TileService.requestListeningState(this, android.content.ComponentName(this, KarakeepModeTile::class.java))
    } catch (e: Exception) {
      Log.w("KarakeepMode", "Impossible d'activer le mode", e)
      stopBlocking()
    }
  }

  private fun stopBlocking() {
    if (powerReceiverRegistered) {
      try {
        unregisterReceiver(powerReceiver)
      } catch (_: Exception) {
      }
      powerReceiverRegistered = false
    }
    drain?.interrupt()
    drain = null
    try {
      tun?.close()
    } catch (_: Exception) {
    }
    val wasActive = tun != null
    tun = null
    powerAppsAllowed = false
    Preferences.saveModeActive(this, false)
    if (wasActive) QuietControl.exit(this)
    TileService.requestListeningState(this, android.content.ComponentName(this, KarakeepModeTile::class.java))
  }

  companion object {
    private val DOWNLOAD_PROVIDERS = listOf(
      "com.android.providers.downloads",
      "com.google.android.providers.downloads",
      "com.android.providers.downloads.ui",
    )

    /**
     * Applications qui gardent internet pendant le mode, mais seulement
     * téléphone branché (demande du 2 décembre : les photos ne se
     * synchronisaient plus). Chacune doit aussi figurer dans les <queries>
     * du manifeste : sans cela, Android 11 et suivants la cachent à
     * Karakeep et elle serait bloquée sans un mot.
     */
    val ON_POWER_APPS = listOf(
      "me.proton.android.drive",
      // Syncthing (export des idées vers le PC), selon la variante installée.
      "com.github.catfriend1.syncthingfork",
      "com.github.catfriend1.syncthingandroid",
      "com.nutomic.syncthingandroid",
    )

    const val ACTION_STOP = "expo.modules.karakeepworker.STOP_KARAKEEP_MODE"

    /** L'utilisateur a-t-il déjà autorisé l'application à être le VPN ? */
    fun isPermitted(context: Context): Boolean = prepare(context) == null

    /** Active le mode. Faux si l'autorisation n'a pas encore été donnée. */
    fun start(context: Context): Boolean {
      if (!isPermitted(context)) return false
      context.startService(Intent(context, KarakeepModeService::class.java))
      return true
    }

    fun stop(context: Context) {
      context.startService(Intent(context, KarakeepModeService::class.java).setAction(ACTION_STOP))
    }
  }
}

package com.slimetrail.blindthrone

import android.app.Activity
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import org.json.JSONObject

/**
 * Native Google Play Billing bridge for Blind Throne's one-time $0.99
 * non-consumable product "online_unlock".
 * - Runs queryPurchases at launch.
 * - Supports explicit Restore Purchase.
 * - Acknowledges purchases automatically.
 * - Internal flavor stays unlocked via BuildConfig.ONLINE_UNLOCK_FREE.
 */
class BillingBridge(
    private val activity: Activity,
    private val webView: WebView
) : PurchasesUpdatedListener {

    companion object {
        const val PRODUCT_ID = "online_unlock"
    }

    @Volatile
    private var unlocked: Boolean = BuildConfig.ONLINE_UNLOCK_FREE

    @Volatile
    private var priceText: String = "$0.99"

    @Volatile
    private var productDetails: ProductDetails? = null

    private var billingClient: BillingClient = BillingClient.newBuilder(activity)
        .setListener(this)
        .enablePendingPurchases(
            PendingPurchasesParams.newBuilder().enableOneTimeProducts().build()
        )
        .build()

    fun start() {
        if (BuildConfig.ONLINE_UNLOCK_FREE) {
            unlocked = true
            notifyWeb("unlocked", "Online is unlocked in this build.")
            return
        }
        connectAndRun {
            queryProductDetailsInternal()
            queryPurchasesInternal(isRestore = false)
        }
    }

    fun destroy() {
        if (billingClient.isReady) {
            billingClient.endConnection()
        }
    }

    private fun connectAndRun(onReady: () -> Unit) {
        if (billingClient.isReady) {
            onReady()
            return
        }
        billingClient.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
                if (result.responseCode == BillingClient.BillingResponseCode.OK) {
                    onReady()
                } else {
                    notifyWeb("error", "Google Play Billing unavailable.")
                }
            }

            override fun onBillingServiceDisconnected() {
                // Next call will reconnect automatically
            }
        })
    }

    private fun queryProductDetailsInternal(onLoaded: ((ProductDetails?) -> Unit)? = null) {
        val product = QueryProductDetailsParams.Product.newBuilder()
            .setProductId(PRODUCT_ID)
            .setProductType(BillingClient.ProductType.INAPP)
            .build()
        val params = QueryProductDetailsParams.newBuilder()
            .setProductList(listOf(product))
            .build()
        billingClient.queryProductDetailsAsync(params) { result, list ->
            if (result.responseCode == BillingClient.BillingResponseCode.OK && list.isNotEmpty()) {
                val details = list.first()
                productDetails = details
                details.oneTimePurchaseOfferDetails?.formattedPrice?.let { priceText = it }
                notifyWeb(if (unlocked) "unlocked" else "ready", "")
                onLoaded?.invoke(details)
            } else {
                onLoaded?.invoke(null)
            }
        }
    }

    private fun queryPurchasesInternal(isRestore: Boolean) {
        val params = QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.INAPP)
            .build()
        billingClient.queryPurchasesAsync(params) { result, purchases ->
            if (result.responseCode != BillingClient.BillingResponseCode.OK) {
                if (isRestore) notifyWeb("error", "Could not check Google Play purchases.")
                return@queryPurchasesAsync
            }
            val found = purchases.firstOrNull {
                it.products.contains(PRODUCT_ID) && it.purchaseState == Purchase.PurchaseState.PURCHASED
            }
            if (found != null) {
                handlePurchasedItem(found, isRestore)
            } else if (isRestore) {
                notifyWeb("not_found", "No previous Online Unlock purchase found on this account.")
            }
        }
    }

    private fun handlePurchasedItem(purchase: Purchase, isRestore: Boolean) {
        if (!purchase.isAcknowledged) {
            val ackParams = AcknowledgePurchaseParams.newBuilder()
                .setPurchaseToken(purchase.purchaseToken)
                .build()
            billingClient.acknowledgePurchase(ackParams) { ackResult ->
                if (ackResult.responseCode == BillingClient.BillingResponseCode.OK) {
                    unlocked = true
                    notifyWeb(
                        if (isRestore) "restored" else "unlocked",
                        if (isRestore) "Purchase restored! Online Family Tables unlocked." else "Online Family Tables unlocked!"
                    )
                }
            }
        } else {
            unlocked = true
            notifyWeb(
                if (isRestore) "restored" else "unlocked",
                if (isRestore) "Purchase restored! Online Family Tables unlocked." else "Online Family Tables unlocked!"
            )
        }
    }

    override fun onPurchasesUpdated(result: BillingResult, purchases: MutableList<Purchase>?) {
        when (result.responseCode) {
            BillingClient.BillingResponseCode.OK -> {
                purchases?.forEach { p ->
                    if (p.products.contains(PRODUCT_ID) && p.purchaseState == Purchase.PurchaseState.PURCHASED) {
                        handlePurchasedItem(p, isRestore = false)
                    }
                }
            }
            BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> {
                queryPurchasesInternal(isRestore = true)
            }
            BillingClient.BillingResponseCode.USER_CANCELED -> {
                notifyWeb("canceled", "Purchase canceled.")
            }
            else -> {
                notifyWeb("error", "Purchase could not be completed.")
            }
        }
    }

    private fun notifyWeb(status: String, message: String) {
        val payload = JSONObject().apply {
            put("unlocked", unlocked)
            put("price", priceText)
            put("status", status)
            put("message", message)
        }.toString()
        activity.runOnUiThread {
            webView.evaluateJavascript(
                "window.__btBillingUpdate && window.__btBillingUpdate($payload);",
                null
            )
        }
    }

    @JavascriptInterface
    fun isUnlocked(): Boolean = unlocked

    @JavascriptInterface
    fun getPriceText(): String = priceText

    @JavascriptInterface
    fun queryPurchases() {
        if (BuildConfig.ONLINE_UNLOCK_FREE) {
            unlocked = true
            notifyWeb("unlocked", "")
            return
        }
        connectAndRun { queryPurchasesInternal(isRestore = false) }
    }

    @JavascriptInterface
    fun restorePurchases() {
        if (BuildConfig.ONLINE_UNLOCK_FREE) {
            unlocked = true
            notifyWeb("restored", "Online is unlocked in this build.")
            return
        }
        connectAndRun { queryPurchasesInternal(isRestore = true) }
    }

    @JavascriptInterface
    fun launchPurchase() {
        if (BuildConfig.ONLINE_UNLOCK_FREE) {
            unlocked = true
            notifyWeb("unlocked", "Online is unlocked in this build.")
            return
        }
        connectAndRun {
            val launchWith: (ProductDetails?) -> Unit = { details ->
                if (details == null) {
                    notifyWeb("error", "Online Unlock product is not available yet on Google Play.")
                } else {
                    val productParams = BillingFlowParams.ProductDetailsParams.newBuilder()
                        .setProductDetails(details)
                        .build()
                    val flowParams = BillingFlowParams.newBuilder()
                        .setProductDetailsParamsList(listOf(productParams))
                        .build()
                    activity.runOnUiThread {
                        billingClient.launchBillingFlow(activity, flowParams)
                    }
                }
            }
            val cached = productDetails
            if (cached != null) launchWith(cached)
            else queryProductDetailsInternal(launchWith)
        }
    }
}

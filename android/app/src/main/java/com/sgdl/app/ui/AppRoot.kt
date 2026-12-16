package com.sgdl.app.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.sgdl.app.AppContainer
import com.sgdl.app.R
import com.sgdl.app.core.Perms
import com.sgdl.app.data.session.Session
import com.sgdl.app.ui.screens.ChangePasswordScreen
import com.sgdl.app.ui.screens.DebtsScreen
import com.sgdl.app.ui.screens.HomeScreen
import com.sgdl.app.ui.screens.InventoryScreen
import com.sgdl.app.ui.screens.LegalGateScreen
import com.sgdl.app.ui.screens.LegalScreen
import com.sgdl.app.ui.screens.LoginScreen
import com.sgdl.app.ui.screens.MarketDetailScreen
import com.sgdl.app.ui.screens.MarketFormScreen
import com.sgdl.app.ui.screens.MarketsScreen
import com.sgdl.app.ui.screens.MoreScreen
import com.sgdl.app.ui.screens.OrderDetailScreen
import com.sgdl.app.ui.screens.OrderFormScreen
import com.sgdl.app.ui.screens.OrdersScreen
import com.sgdl.app.ui.screens.PaymentFormScreen
import com.sgdl.app.ui.screens.PaymentsScreen
import com.sgdl.app.ui.screens.ProductsScreen
import com.sgdl.app.ui.screens.SettingsScreen
import com.sgdl.app.ui.screens.SyncScreen
import com.sgdl.app.ui.screens.VisitsScreen

val LocalContainer = staticCompositionLocalOf<AppContainer> { error("No AppContainer") }

/** Gate: sign-in → forced password change → terms acceptance → the app. */
@Composable
fun AppRoot() {
    val c = LocalContainer.current
    val session by c.session.state.collectAsStateWithLifecycle()
    val s = session
    when {
        s == null -> LoginScreen()
        s.mustChangePassword -> ChangePasswordScreen(forced = true, onDone = {})
        !s.legal.accepted -> LegalGateScreen(s)
        else -> MainShell(s)
    }
}

object Routes {
    const val HOME = "home"
    const val MARKETS = "markets"
    const val MARKET = "market/{id}"
    const val MARKET_NEW = "market-new"
    const val VISITS = "visits"
    const val PRODUCTS = "products"
    const val ORDERS = "orders"
    const val ORDER = "order/{id}"
    const val ORDER_NEW = "order-new?marketId={marketId}&from={from}"
    const val ORDER_EDIT = "order-edit/{id}"
    const val ORDER_PAY = "order-pay/{id}"
    const val PAYMENTS = "payments"
    const val DEBTS = "debts"
    const val INVENTORY = "inventory"
    const val SYNC = "sync"
    const val SETTINGS = "settings"
    const val LEGAL = "legal"
    const val MORE = "more"
    const val PASSWORD = "password"

    fun market(id: String) = "market/$id"
    fun order(id: String) = "order/$id"
    fun newOrder(marketId: String? = null, from: String? = null): String {
        val params = listOfNotNull(marketId?.let { "marketId=$it" }, from?.let { "from=$it" })
        return if (params.isEmpty()) "order-new" else "order-new?" + params.joinToString("&")
    }
    fun editOrder(id: String) = "order-edit/$id"
    fun payOrder(id: String) = "order-pay/$id"
}

data class TopDest(val route: String, @StringRes val label: Int, val icon: ImageVector)

private val HOME = TopDest(Routes.HOME, R.string.nav_home, Icons.Filled.Home)
private val MARKETS = TopDest(Routes.MARKETS, R.string.nav_markets, Icons.Filled.Place)
private val ORDERS = TopDest(Routes.ORDERS, R.string.nav_orders, Icons.Filled.ShoppingCart)
private val VISITS = TopDest(Routes.VISITS, R.string.nav_visits, Icons.Filled.LocationOn)
private val PRODUCTS = TopDest(Routes.PRODUCTS, R.string.nav_products, Icons.AutoMirrored.Filled.List)
private val DEBTS = TopDest(Routes.DEBTS, R.string.nav_debts, Icons.Filled.Warning)
private val INVENTORY = TopDest(Routes.INVENTORY, R.string.nav_inventory, Icons.Filled.Build)
private val MORE = TopDest(Routes.MORE, R.string.nav_more, Icons.Filled.Menu)

/** Bottom bar / rail: the four sections a role uses most, then "More". */
fun topDestinations(role: String): List<TopDest> = when (role) {
    Perms.EMPLOYEE -> listOf(HOME, MARKETS, ORDERS, VISITS, MORE)
    Perms.CEO -> listOf(HOME, MARKETS, ORDERS, DEBTS, MORE)
    Perms.STOCKER -> listOf(HOME, ORDERS, INVENTORY, PRODUCTS, MORE)
    else -> listOf(HOME, MARKETS, ORDERS, VISITS, MORE)
}

fun NavHostController.navigateTop(route: String) {
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

@Composable
fun MainShell(session: Session) {
    val nav = rememberNavController()
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    val items = topDestinations(session.user.role)
    val entry by nav.currentBackStackEntryAsState()
    val current = entry?.destination?.route

    Row(Modifier.fillMaxSize()) {
        if (wide) {
            NavigationRail {
                for (d in items) {
                    NavigationRailItem(
                        selected = current == d.route,
                        onClick = { nav.navigateTop(d.route) },
                        icon = { Icon(d.icon, contentDescription = null) },
                        label = { Text(stringResource(d.label)) },
                    )
                }
            }
        }
        Scaffold(
            modifier = Modifier.weight(1f),
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
            bottomBar = {
                if (!wide) {
                    NavigationBar {
                        for (d in items) {
                            NavigationBarItem(
                                selected = current == d.route,
                                onClick = { nav.navigateTop(d.route) },
                                icon = { Icon(d.icon, contentDescription = null) },
                                label = { Text(stringResource(d.label), maxLines = 1) },
                            )
                        }
                    }
                }
            },
        ) { padding ->
            val insets = if (wide) Modifier.windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Bottom + WindowInsetsSides.End)) else Modifier
            Box(Modifier.fillMaxSize().padding(padding).then(insets)) {
                AppNavHost(nav, items.map { it.route }.toSet())
            }
        }
    }
}

@Composable
private fun AppNavHost(nav: NavHostController, topRoutes: Set<String>) {
    val back: () -> Unit = { nav.popBackStack() }
    // Sections in the bottom bar / rail have no back arrow; the same screens opened from "More" do.
    fun backFor(route: String): (() -> Unit)? = if (route in topRoutes) null else back
    NavHost(navController = nav, startDestination = Routes.HOME) {
        composable(Routes.HOME) { HomeScreen(nav) }
        composable(Routes.MARKETS) { MarketsScreen(nav, onBack = backFor(Routes.MARKETS)) }
        composable(Routes.MARKET_NEW) { MarketFormScreen(nav, onBack = back) }
        composable(Routes.MARKET, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
            MarketDetailScreen(nav, it.arguments?.getString("id").orEmpty(), onBack = back)
        }
        composable(Routes.VISITS) { VisitsScreen(nav, onBack = backFor(Routes.VISITS)) }
        composable(Routes.PRODUCTS) { ProductsScreen(onBack = backFor(Routes.PRODUCTS)) }
        composable(Routes.ORDERS) { OrdersScreen(nav, onBack = backFor(Routes.ORDERS)) }
        composable(
            Routes.ORDER_NEW,
            arguments = listOf(
                navArgument("marketId") { type = NavType.StringType; nullable = true; defaultValue = null },
                navArgument("from") { type = NavType.StringType; nullable = true; defaultValue = null },
            ),
        ) { OrderFormScreen(nav, orderId = null, presetMarketId = it.arguments?.getString("marketId"), fromOrderId = it.arguments?.getString("from"), onBack = back) }
        composable(Routes.ORDER_EDIT, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
            OrderFormScreen(nav, orderId = it.arguments?.getString("id"), presetMarketId = null, fromOrderId = null, onBack = back)
        }
        composable(Routes.ORDER, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
            OrderDetailScreen(nav, it.arguments?.getString("id").orEmpty(), onBack = back)
        }
        composable(Routes.ORDER_PAY, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
            PaymentFormScreen(it.arguments?.getString("id").orEmpty(), onBack = back)
        }
        composable(Routes.PAYMENTS) { PaymentsScreen(nav, onBack = back) }
        composable(Routes.DEBTS) { DebtsScreen(nav, onBack = backFor(Routes.DEBTS)) }
        composable(Routes.INVENTORY) { InventoryScreen(onBack = backFor(Routes.INVENTORY)) }
        composable(Routes.SYNC) { SyncScreen(nav, onBack = back) }
        composable(Routes.SETTINGS) { SettingsScreen(nav, onBack = back) }
        composable(Routes.LEGAL) { LegalScreen(onBack = back) }
        composable(Routes.MORE) { MoreScreen(nav) }
        composable(Routes.PASSWORD) { ChangePasswordScreen(forced = false, onDone = {}, onBack = back) }
    }
}

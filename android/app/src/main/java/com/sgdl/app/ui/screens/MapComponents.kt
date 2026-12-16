package com.sgdl.app.ui.screens

import android.graphics.Color as AndroidColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.sgdl.app.data.db.MarketEntity
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.expressions.Expression
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.PropertyFactory
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.Point

/** OpenFreeMap vector tiles (OpenStreetMap data); attribution is shown by the map. */
const val OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/liberty"

/** Algiers, when nothing better is known. */
private val DEFAULT_CENTER = LatLng(36.7538, 3.0588)

/** A MapView that follows the screen's lifecycle and is destroyed with the composable. */
@Composable
fun rememberMapView(): MapView {
    val context = LocalContext.current
    val mapView = remember { MapView(context).apply { onCreate(null) } }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, mapView) {
        var started = false
        var resumed = false
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> if (!started) { mapView.onStart(); started = true }
                Lifecycle.Event.ON_RESUME -> if (!resumed) { mapView.onResume(); resumed = true }
                Lifecycle.Event.ON_PAUSE -> if (resumed) { mapView.onPause(); resumed = false }
                Lifecycle.Event.ON_STOP -> if (started) { mapView.onStop(); started = false }
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            if (resumed) mapView.onPause()
            if (started) mapView.onStop()
            mapView.onDestroy()
        }
    }
    return mapView
}

private const val MARKETS_SOURCE = "markets"
private const val MARKETS_DOTS = "markets-dots"
private const val MARKETS_LABELS = "markets-labels"

/** Markets with coordinates as dots (names from zoom 12); tapping a dot opens the market. */
@Composable
fun MarketsMap(markets: List<MarketEntity>, onMarketClick: (String) -> Unit, modifier: Modifier = Modifier) {
    val mapView = rememberMapView()
    val onClick by rememberUpdatedState(onMarketClick)
    var style by remember { mutableStateOf<Style?>(null) }
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    var fitted by remember { mutableStateOf(false) }
    val dotColor = MaterialTheme.colorScheme.primary.toArgb()

    AndroidView(factory = {
        mapView.getMapAsync { m ->
            m.cameraPosition = CameraPosition.Builder().target(DEFAULT_CENTER).zoom(5.0).build()
            m.setStyle(Style.Builder().fromUri(OPENFREEMAP_STYLE)) { s ->
                s.addSource(GeoJsonSource(MARKETS_SOURCE))
                s.addLayer(
                    CircleLayer(MARKETS_DOTS, MARKETS_SOURCE).withProperties(
                        PropertyFactory.circleRadius(7f),
                        PropertyFactory.circleColor(dotColor),
                        PropertyFactory.circleStrokeColor(AndroidColor.WHITE),
                        PropertyFactory.circleStrokeWidth(2f),
                    ),
                )
                s.addLayer(
                    SymbolLayer(MARKETS_LABELS, MARKETS_SOURCE).withProperties(
                        PropertyFactory.textField(Expression.get("name")),
                        PropertyFactory.textFont(arrayOf("Noto Sans Regular")),
                        PropertyFactory.textSize(12f),
                        PropertyFactory.textOffset(arrayOf(0f, 1.3f)),
                        PropertyFactory.textAnchor("top"),
                        PropertyFactory.textHaloColor(AndroidColor.WHITE),
                        PropertyFactory.textHaloWidth(1.5f),
                    ).apply { minZoom = 12f },
                )
                m.addOnMapClickListener { point ->
                    val screen = m.projection.toScreenLocation(point)
                    val id = m.queryRenderedFeatures(screen, MARKETS_DOTS).firstOrNull()?.getStringProperty("id")
                    if (id != null) onClick(id)
                    id != null
                }
                map = m
                style = s
            }
        }
        mapView
    }, modifier = modifier)

    LaunchedEffect(style, markets) {
        val s = style ?: return@LaunchedEffect
        val placed = markets.filter { it.lat != null && it.lng != null }
        val features = placed.map { mk ->
            Feature.fromGeometry(Point.fromLngLat(mk.lng!!, mk.lat!!)).apply {
                addStringProperty("id", mk.id)
                addStringProperty("name", mk.name)
            }
        }
        s.getSourceAs<GeoJsonSource>(MARKETS_SOURCE)?.setGeoJson(FeatureCollection.fromFeatures(features))
        val m = map ?: return@LaunchedEffect
        if (!fitted && placed.isNotEmpty()) {
            fitted = true
            val points = placed.map { LatLng(it.lat!!, it.lng!!) }
            if (points.size == 1) {
                m.moveCamera(CameraUpdateFactory.newLatLngZoom(points[0], 14.0))
            } else {
                m.moveCamera(CameraUpdateFactory.newLatLngBounds(LatLngBounds.Builder().includes(points).build(), 80))
            }
        }
    }
}

private const val PICK_SOURCE = "picked"
private const val PICK_LAYER = "picked-dot"

/** Tap the map to place the market; the pin follows [lat]/[lng] (also when set by GPS). */
@Composable
fun LocationPickerMap(lat: Double?, lng: Double?, onPick: (Double, Double) -> Unit, modifier: Modifier = Modifier) {
    val mapView = rememberMapView()
    val pick by rememberUpdatedState(onPick)
    var style by remember { mutableStateOf<Style?>(null) }
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    val dotColor = MaterialTheme.colorScheme.primary.toArgb()

    AndroidView(factory = {
        mapView.getMapAsync { m ->
            val start = if (lat != null && lng != null) LatLng(lat, lng) else DEFAULT_CENTER
            m.cameraPosition = CameraPosition.Builder().target(start).zoom(if (lat != null) 16.0 else 11.0).build()
            m.setStyle(Style.Builder().fromUri(OPENFREEMAP_STYLE)) { s ->
                s.addSource(GeoJsonSource(PICK_SOURCE))
                s.addLayer(
                    CircleLayer(PICK_LAYER, PICK_SOURCE).withProperties(
                        PropertyFactory.circleRadius(9f),
                        PropertyFactory.circleColor(dotColor),
                        PropertyFactory.circleStrokeColor(AndroidColor.WHITE),
                        PropertyFactory.circleStrokeWidth(3f),
                    ),
                )
                m.addOnMapClickListener { p ->
                    pick(p.latitude, p.longitude)
                    true
                }
                map = m
                style = s
            }
        }
        mapView
    }, modifier = modifier)

    LaunchedEffect(style, lat, lng) {
        val s = style ?: return@LaunchedEffect
        val features = if (lat != null && lng != null) listOf(Feature.fromGeometry(Point.fromLngLat(lng, lat))) else emptyList()
        s.getSourceAs<GeoJsonSource>(PICK_SOURCE)?.setGeoJson(FeatureCollection.fromFeatures(features))
        if (lat != null && lng != null) {
            val m = map ?: return@LaunchedEffect
            val target = LatLng(lat, lng)
            val zoom = maxOf(m.cameraPosition.zoom, 15.0)
            m.animateCamera(CameraUpdateFactory.newLatLngZoom(target, zoom))
        }
    }
}

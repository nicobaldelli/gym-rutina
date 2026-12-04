package io.github.nicobaldelli.gymrutina.wear

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.ambient.AmbientLifecycleObserver
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.Button
import androidx.wear.compose.material.ButtonDefaults
import androidx.wear.compose.material.Chip
import androidx.wear.compose.material.ChipDefaults
import androidx.wear.compose.material.CircularProgressIndicator
import androidx.wear.compose.material.Colors
import androidx.wear.compose.material.ListHeader
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Picker
import androidx.wear.compose.material.PositionIndicator
import androidx.wear.compose.material.Scaffold
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TimeText
import androidx.wear.compose.material.rememberPickerState
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import kotlinx.coroutines.delay

// Misma paleta que la app del teléfono: naranja para las acciones, crema para lo hecho.
private val Orange = Color(0xFFFF7A1A)
private val Cream = Color(0xFFF3E6D2)
private val Muted = Color(0xFF8D9198)
private val GymColors = Colors(
    primary = Orange,
    primaryVariant = Color(0xFFFF9547),
    secondary = Cream,
    secondaryVariant = Cream,
    background = Color.Black,
    surface = Color(0xFF17191D),
    onPrimary = Color(0xFF150B03),
    onSecondary = Color(0xFF150B03),
    onBackground = Color(0xFFF3F3F1),
    onSurface = Color(0xFFF3F3F1),
    onSurfaceVariant = Muted
)

class MainActivity : ComponentActivity() {
    // true cuando el reloj entra en modo de bajo consumo (muñeca abajo)
    private val ambient = mutableStateOf(false)

    private val ambientCallback = object : AmbientLifecycleObserver.AmbientLifecycleCallback {
        override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) {
            ambient.value = true
        }

        override fun onExitAmbient() {
            ambient.value = false
        }
    }

    private val askNotifications =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Con esto el timer sigue siendo la pantalla activa: al girar la muñeca se ve el timer.
        lifecycle.addObserver(AmbientLifecycleObserver(this, ambientCallback))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        setContent { GymWearApp(ambient = ambient.value) }
    }
}

@Composable
fun GymWearApp(ambient: Boolean) {
    val nav = rememberSwipeDismissableNavController()
    val ctx = LocalContext.current
    MaterialTheme(colors = GymColors) {
        SwipeDismissableNavHost(navController = nav, startDestination = "home") {
            composable("home") {
                HomeScreen(
                    onNew = { nav.navigate("new") },
                    onStart = { sec ->
                        TimerController.start(ctx, sec)
                        nav.navigate("run")
                    },
                    onOpenRunning = { nav.navigate("run") }
                )
            }
            composable("new") {
                NewTimerScreen(onStart = { sec ->
                    TimerController.start(ctx, sec)
                    nav.navigate("run") { popUpTo("home") }
                })
            }
            composable("run") {
                RunScreen(ambient = ambient, onDone = { nav.popBackStack("home", false) })
            }
        }
        // Si la app se abre con un timer corriendo, va directo a él.
        LaunchedEffect(Unit) {
            if (TimerStore.isRunning(ctx)) nav.navigate("run")
        }
    }
}

/** Lista: timer en curso (si hay), "Nuevo" y los recientes, el último usado arriba. */
@Composable
fun HomeScreen(onNew: () -> Unit, onStart: (Int) -> Unit, onOpenRunning: () -> Unit) {
    val ctx = LocalContext.current
    val listState = rememberScalingLazyListState()
    var recents by remember { mutableStateOf(TimerStore.recents(ctx)) }
    var remaining by remember { mutableIntStateOf(0) }

    LaunchedEffect(Unit) {
        while (true) {
            recents = TimerStore.recents(ctx)
            val ms = TimerStore.endWall(ctx) - System.currentTimeMillis()
            remaining = if (ms > 0L) ((ms + 999L) / 1000L).toInt() else 0
            delay(500L)
        }
    }

    Scaffold(
        timeText = { TimeText() },
        positionIndicator = { PositionIndicator(scalingLazyListState = listState) }
    ) {
        ScalingLazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
            item { ListHeader { Text("Descanso") } }
            if (remaining > 0) {
                item {
                    Chip(
                        onClick = onOpenRunning,
                        label = { Text("En curso") },
                        secondaryLabel = { Text(formatTime(remaining)) },
                        colors = ChipDefaults.primaryChipColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
            item {
                Chip(
                    onClick = onNew,
                    label = { Text("Nuevo") },
                    secondaryLabel = { Text("Elegir minutos y segundos") },
                    colors = ChipDefaults.secondaryChipColors(),
                    modifier = Modifier.fillMaxWidth()
                )
            }
            if (recents.isNotEmpty()) {
                item { ListHeader { Text("Recientes") } }
            }
            items(recents.size) { i ->
                val sec = recents[i]
                Chip(
                    onClick = { onStart(sec) },
                    label = { Text(formatTime(sec), fontSize = 22.sp, fontWeight = FontWeight.Bold) },
                    colors = ChipDefaults.secondaryChipColors(),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
    }
}

/** Dos pasos, uno por vez para que el bisel siempre mueva lo que se ve: minutos y después segundos. */
@Composable
fun NewTimerScreen(onStart: (Int) -> Unit) {
    val minutes = rememberPickerState(initialNumberOfOptions = 60, initiallySelectedOption = 1)
    val seconds = rememberPickerState(initialNumberOfOptions = 60, initiallySelectedOption = 0)
    var step by remember { mutableIntStateOf(0) } // 0 = minutos, 1 = segundos

    Column(
        modifier = Modifier.fillMaxSize(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Spacer(Modifier.height(20.dp))
        Text(
            text = if (step == 0) "Minutos" else "Segundos",
            color = MaterialTheme.colors.primary,
            fontSize = 14.sp
        )
        Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.Center) {
            if (step == 0) {
                Picker(
                    state = minutes,
                    contentDescription = "Minutos",
                    modifier = Modifier.size(width = 96.dp, height = 96.dp)
                ) { option ->
                    Text("%02d".format(option), fontSize = 38.sp, fontWeight = FontWeight.Bold)
                }
            } else {
                Picker(
                    state = seconds,
                    contentDescription = "Segundos",
                    modifier = Modifier.size(width = 96.dp, height = 96.dp)
                ) { option ->
                    Text("%02d".format(option), fontSize = 38.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (step == 1) {
                Button(
                    onClick = { step = 0 },
                    colors = ButtonDefaults.secondaryButtonColors(),
                    modifier = Modifier.size(ButtonDefaults.SmallButtonSize)
                ) { Text("‹") }
                Spacer(Modifier.width(10.dp))
            }
            Button(
                onClick = {
                    if (step == 0) {
                        step = 1
                    } else {
                        val total = minutes.selectedOption * 60 + seconds.selectedOption
                        if (total > 0) onStart(total)
                    }
                },
                modifier = Modifier
                    .height(ButtonDefaults.SmallButtonSize)
                    .width(96.dp)
            ) {
                Text(
                    if (step == 0) "Seguir"
                    else "Iniciar " + formatTime(minutes.selectedOption * 60 + seconds.selectedOption)
                )
            }
        }
        Spacer(Modifier.height(14.dp))
    }
}

/** Cuenta regresiva: tiempo grande, aro que se va llenando y los botones +15 s y cancelar. */
@Composable
fun RunScreen(ambient: Boolean, onDone: () -> Unit) {
    val ctx = LocalContext.current
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var end by remember { mutableLongStateOf(TimerStore.endWall(ctx)) }
    var total by remember { mutableIntStateOf(TimerStore.totalSec(ctx)) }

    LaunchedEffect(Unit) {
        var doneSince = 0L
        while (true) {
            now = System.currentTimeMillis()
            val stored = TimerStore.endWall(ctx)
            if (stored > 0L) {
                end = stored // refleja el +15 s
                total = TimerStore.totalSec(ctx)
            }
            val rem = end - now
            if (stored == 0L && rem > 0L) { // lo cancelaron desde otro lado
                onDone()
                break
            }
            if (rem <= 0L) {
                if (doneSince == 0L) doneSince = now
                // Respaldo: si la alarma no llegó a avisar, avisa la pantalla.
                if (stored != 0L && now - doneSince > 800L) {
                    Haptics.finish(ctx)
                    TimerController.cancel(ctx)
                }
                if (now - doneSince > 2500L) {
                    onDone()
                    break
                }
            }
            delay(200L)
        }
    }

    val remMs = end - now
    val secLeft = if (remMs > 0L) ((remMs + 999L) / 1000L).toInt() else 0
    val progress = if (total > 0) (1f - remMs.toFloat() / (total * 1000f)).coerceIn(0f, 1f) else 1f
    val lastSeconds = secLeft in 1..5

    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        if (!ambient) {
            CircularProgressIndicator(
                progress = progress,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(3.dp),
                indicatorColor = MaterialTheme.colors.primary,
                trackColor = Color(0xFF23262C),
                strokeWidth = 5.dp
            )
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = if (secLeft > 0) "Descanso" else "Listo",
                color = if (ambient) Muted else MaterialTheme.colors.onSurfaceVariant,
                fontSize = 13.sp
            )
            Text(
                text = formatTime(secLeft),
                fontSize = 46.sp,
                fontWeight = FontWeight.Bold,
                color = when {
                    ambient -> Muted
                    lastSeconds || secLeft == 0 -> MaterialTheme.colors.primary
                    else -> MaterialTheme.colors.onBackground
                }
            )
            if (!ambient && secLeft > 0) {
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Button(
                        onClick = { TimerController.addSeconds(ctx, 15) },
                        colors = ButtonDefaults.secondaryButtonColors(),
                        modifier = Modifier.size(ButtonDefaults.SmallButtonSize)
                    ) { Text("+15") }
                    Spacer(Modifier.width(12.dp))
                    Button(
                        onClick = {
                            TimerController.cancel(ctx)
                            onDone()
                        },
                        colors = ButtonDefaults.secondaryButtonColors(),
                        modifier = Modifier.size(ButtonDefaults.SmallButtonSize)
                    ) { Text("✕") }
                }
            }
        }
    }
}

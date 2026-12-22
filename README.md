# Mesa No-Limit · Texas Hold'em

Simulador de práctica de **Texas Hold'em No Limit** contra oponentes controlados por IA. Funciona íntegramente en el navegador: no hay backend, cuentas ni dependencias externas obligatorias.

El objetivo es entrenar decisiones preflop, flop, turn y river, gestionar el stack y entender por qué una mano gana o pierde. Incluye modos de mano rápida, torneo y entrenamiento con equidad estimada y consejos.

---

## Cómo ejecutar

### Opción 1: abrir el archivo directamente

Abre `index.html` en un navegador moderno (Chrome, Edge, Firefox o Safari reciente).

La aplicación se ha diseñado con scripts clásicos UMD y **sin módulos ES** precisamente para que funcione con `file://` sin necesidad de servidor.

### Opción 2: servidor estático opcional

Si tu navegador bloquea `localStorage` para archivos locales, puedes servir la carpeta con cualquier servidor estático. No es un backend de la aplicación; solo entrega los archivos:

```bash
python -m http.server 8000
# Abre http://localhost:8000
```

No se necesita `npm install` para jugar.

### Tests

Requiere Node.js 22.8 o superior:

```bash
npm test
```

Los tests no usan dependencias externas: usan `node:test`, `node:assert` y un DOM mínimo propio para probar la UI y el arranque.

---

## Características

- **Mesa de 4 a 6 jugadores**: tú + 3, 4 o 5 rivales IA.
- **Stacks configurables** (1.000 fichas por defecto).
- **Ciegas configurables** y aumento por niveles en modo torneo.
- **Botón, ciega pequeña y ciega grande** con rotación correcta, incluyendo reglas de heads-up.
- **Todas las acciones**: fold, check, call, bet, raise y all-in.
- **Validación de subidas mínimas** y tratamiento especial de all-ins cortos.
- **Main pot y side pots** para all-ins múltiples, con devolución de apuestas no igualadas.
- **Reparto de empates** y odd chips al primer jugador a la izquierda del botón.
- **Evaluador completo** de 7 cartas: carta alta, pareja, doble pareja, trío, escalera, color, full house, póker y escalera de color.
- **IA con personalidad, posición, pot odds, dificultad e historial del héroe**.
- **Entrenador** con equidad Monte Carlo, pot odds y sugerencia de jugada en modo Entrenamiento.
- **Estadísticas persistentes**: manos, victorias, VPIP, PFR, agresividad y showdowns.
- **Gráfico Canvas** de evolución del stack.
- **Historial de acciones** de la mano y **replay paso a paso**.
- **Persistencia en localStorage** de configuración, estadísticas y stacks.
- **Diseño responsive** con tema oscuro de casino y atajos de teclado.

---

## Estructura del proyecto

```text
poker-holdem/
├── index.html                  # Estructura de la mesa, paneles y modales
├── style.css                   # Tema casino, cartas, responsive y animaciones
├── package.json                # Script de tests; sin dependencias
├── README.md
├── js/
│   ├── deck.js                 # Baraja, shuffle Fisher-Yates, reparto y parseo
│   ├── handEvaluator.js        # Evaluador 5–7 cartas y comparación de manos
│   ├── gameEngine.js           # Estado, turnos, apuestas, botes, showdown
│   ├── ai.js                   # Equity Monte Carlo, personalidades y consejos
│   ├── stats.js                # localStorage, estadísticas y snapshots
│   ├── ui.js                   # Renderizado DOM, controles y modales
│   └── main.js                 # Orquestador: arranque, turnos IA y persistencia
└── tests/
    ├── handEvaluator.test.js
    ├── gameEngine.test.js
    ├── ai.test.js
    ├── stats.test.js
    ├── ui.test.js
    └── main.test.js
```

Los módulos del navegador se exponen bajo `window.Poker` y también funcionan con `require()` en Node para los tests.

---

## Cómo jugar

1. Pulsa **Configurar** para elegir rivales, stack, ciegas, modo y dificultad.
2. La mano empieza automáticamente.
3. En tu turno usa los botones o los atajos:
   - **F**: retirarse.
   - **C**: pasar o igualar, según corresponda.
   - **R**: apostar/subir.
   - **A**: all-in.
   - **Espacio / Enter**: siguiente mano cuando termina.
   - **Esc**: cerrar un modal.
   - **← / →**: navegar por el replay.
4. En modo Entrenamiento se muestra la equidad estimada y una recomendación.
5. Al terminar la mano puedes leer el resultado, ver el desglose de botes y abrir el **replay**.

### Modos

| Modo | Comportamiento |
|---|---|
| **Mano rápida** | Ciegas fijas. Los stacks a cero se recargan al empezar la siguiente mano. |
| **Entrenamiento** | Igual que mano rápida, con equidad y consejos activables. |
| **Torneo** | Sin recargas. Los jugadores eliminados dejan de recibir manos. Ciegas crecientes cada N manos hasta que queda un campeón. |

En modo torneo, si el jugador humano queda eliminado pero siguen dos o más rivales, puede continuar como observador hasta que haya campeón.

---

## Reglas implementadas

### Orden de juego

- El botón rota entre los jugadores con fichas al inicio de cada mano.
- Con más de dos jugadores: SB a la izquierda del botón, BB a su izquierda y primera acción preflop para el jugador a la izquierda del BB.
- En **heads-up**: el botón es también la ciega pequeña, actúa primero preflop y también primero en flop, turn y river.
- Después del flop, la primera acción corresponde al primer jugador activo a la izquierda del botón.

### Apuestas

- No Limit: se puede apostar cualquier cantidad entera entre el mínimo legal y el stack.
- La apuesta mínima de apertura es la ciega grande.
- La subida mínima completa usa el tamaño de la última subida completa.
- Una subida all-in inferior al mínimo se permite, pero **no reabre la acción** para quien ya había actuado.
- La ciega grande conserva su opción de subir si todos igualan.
- Si un jugador no puede cubrir una subida, puede ir all-in por menos.

### Botes y showdown

- Cada nivel de contribución crea una capa de bote.
- Las fichas de jugadores retirados son *dead money* y se quedan en el bote.
- Un jugador solo es elegible para un bote si contribuyó al menos hasta su tope y no se retiró.
- La parte de la apuesta más alta que nadie igualó se devuelve antes de repartir.
- Los empates dividen el bote; los odd chips van al primer ganador a la izquierda del botón.
- El ganador se determina con la mejor mano de cinco entre sus dos cartas privadas y las cinco comunitarias.

### Evaluador de manos

Categorías de menor a mayor:

1. Carta alta
2. Pareja
3. Doble pareja
4. Trío
5. Escalera
6. Color
7. Full house
8. Póker
9. Escalera de color / escalera real

Incluye la rueda `A-2-3-4-5` como escalera al 5, desempates por kicker y comparación lexicográfica completa. El evaluador genera como máximo las 21 combinaciones de 5 cartas de una mano de 7; es directo, fácil de auditar y suficientemente rápido para Monte Carlo.

---

## IA

### Personalidades

| Personalidad | Estilo |
|---|---|
| **TAG** | Juega selectivo y agresivo; farol moderado. |
| **Loose-passive** | Entra en muchas manos, paga más de lo que sube. |
| **Maniac** | Muy agresivo, apuestas grandes y faroles frecuentes. |
| **Roca** | Extremadamente selectivo; solo sigue con manos fuertes. |

Los rivales se asignan desde `AI_ROSTER` en `js/gameEngine.js` y sus parámetros viven en `PERSONALITIES` en `js/ai.js`.

### Qué considera la IA

- **Equidad Monte Carlo** contra manos aleatorias de los rivales activos. No ve las cartas de nadie.
- **Posición relativa** entre los jugadores que siguen en la mano.
- **Pot odds** y margen de pago según personalidad.
- **Tamaño del stack y compromiso** con el bote.
- **Dificultad**: más ruido y errores en fácil; menos ruido y mejor uso de posición/pot odds en difícil.
- **Historial del héroe**: si te retiras mucho, farolea más; si eres muy agresivo, se protege más.
- **Faroles y slowplay** ocasionales; el maniac farolea mucho y la roca casi nunca.

En modo Entrenamiento la equidad se calcula contra los rivales que quedan en la mano. Es una aproximación: no modela rangos concretos ni el historial exacto de cada rival.

### Cómo extender la IA

1. Añade una personalidad en `js/ai.js`:

```js
shark: {
  id: 'shark',
  label: 'Shark',
  shortLabel: 'Shark',
  description: 'Ajusta sus rangos y presiona en posición.',
  aggression: 0.8,
  valueEdge: 0.12,
  raiseEdge: 0.15,
  callMargin: 0.01,
  bluff: 0.14,
  sizing: 0.7
}
```

2. Si quieres un nuevo rival en la mesa, añádelo a `AI_ROSTER` en `js/gameEngine.js`:

```js
{ id: 'ai-6', name: 'Iris', avatar: '🐍', personality: 'shark' }
```

3. Ajusta `decide()` si quieres introducir rangos de apertura, lectura de texturas de board o tamaños de apuesta distintos.
4. Para una IA más avanzada, sustituye las manos aleatorias de `estimateEquity()` por rangos ponderados por posición y acción previa.

### Dificultad

- **Fácil**: 70 simulaciones, ruido alto, errores ocasionales y menos faroles.
- **Medio**: 130 simulaciones y comportamiento equilibrado.
- **Difícil**: 200 simulaciones, menos ruido, más uso de posición y faroles mejor balanceados.

---

## Entrenador

En modo Entrenamiento aparece un panel con:

- **Equidad estimada** de tu mano contra los rivales activos.
- **Pot odds** necesarias para igualar.
- **Sugerencia** de pasar, igualar, subir o retirarse.
- Contexto: bote, cantidad para igualar, número de rivales.

La sugerencia es didáctica y heurística; no es una solución GTO. La equidad se puede activar o desactivar con el interruptor del panel o desde la configuración.

---

## Estadísticas y persistencia

Se guardan en `localStorage` con estas claves:

```text
pokerNLHE.config.v1
pokerNLHE.stats.v1
pokerNLHE.table.v1
```

### Estadísticas

- **Manos jugadas**.
- **Manos ganadas** y porcentaje de victoria.
- **VPIP**: porcentaje de manos en las que pusiste dinero voluntariamente antes del flop.
- **PFR**: porcentaje de manos en las que subiste preflop.
- **Factor de agresividad**: `(apuestas + subidas) / calls`. Si no hubo calls, se muestra `∞`.
- **Showdowns** y porcentaje ganado.
- **Resultado neto** y bote más grande.
- **Historial del stack** para el gráfico Canvas.

### Persistencia de mesa

Después de cada mano se guarda un snapshot con stacks, botón, número de mano, nivel, configuración y campeón si el torneo terminó. Al recargar se continúa desde ese punto. No se guarda una mano a medias: si recargas durante una mano, se restaura el estado de la última mano completada.

La configuración también se guarda al cambiarla. Si el navegador bloquea `localStorage`, la aplicación sigue funcionando en memoria y avisa mediante la ausencia de persistencia.

---

## Tests

```bash
npm test
```

Cobertura principal:

- Las nueve categorías del evaluador, rueda, kickers, empates y mejor mano de 7.
- Main pot, side pots, dead money y capas sin elegibles.
- Subida mínima, opción de la BB, heads-up y all-in corto que no reabre la acción.
- Devolución de apuesta no igualada y split pots controlados.
- Simulación aleatoria con conservación de fichas y cierre de manos.
- Equidad Monte Carlo, personalidades y legalidad de acciones de la IA.
- Idempotencia de estadísticas, persistencia y snapshots.
- Renderizado de la UI, resultado, replay, modales y arranque completo de `main.js` con un DOM simulado.

Los tests usan `--test-isolation=none` para poder ejecutarse también en entornos que bloquean la creación de procesos hijos. No requieren navegador ni dependencias.

---

## Decisiones de diseño

### Vanilla JavaScript en lugar de React

El requisito principal era que la aplicación funcionase sin backend y, preferiblemente, abriendo `index.html` directamente. Evitar un bundler y usar scripts clásicos con UMD reduce la fricción, permite depurar abriendo las herramientas del navegador y mantiene el proyecto fácil de extender.

### Motor puro y síncrono

`gameEngine.js` no conoce la IA, el DOM ni `localStorage`. Expone métodos como `startHand()`, `act()`, `getLegalActions()` y `getTableSnapshot()`. `main.js` decide cuándo actúa cada jugador. Esto hace que las reglas se puedan probar sin navegador y que la interfaz sea reemplazable.

### Evaluador por combinaciones

Para 7 cartas solo hay 21 combinaciones de 5. Evaluarlas todas es más fácil de auditar que un evaluador optimizado con tablas, y sigue siendo rápido para las simulaciones de equidad. Si se necesitasen millones de simulaciones, el siguiente paso sería un evaluador de 7 cartas directo o tablas precalculadas.

### Botes por niveles de contribución

Construir capas ordenadas por contribución total maneja de forma natural main pot, side pots, jugadores retirados y all-ins múltiples. La devolución de la apuesta no igualada se hace antes de construir las capas para que no queden side pots huérfanos.

### IA por equity frente a manos aleatorias

Es una base realista y barata computacionalmente. No pretende ser GTO ni explotar rangos exactos, pero combina equidad, pot odds, posición, personalidad, dificultad y tendencias del héroe para que las decisiones no sean predecibles.

### Persistencia ligera

Se guarda el estado al finalizar cada mano, no en cada acción. Es suficiente para conservar stack, estadísticas y configuración sin complejidad de serialización de una mano en curso.

---

## Limitaciones conocidas

- No hay multijugador ni backend; es una práctica individual.
- La equidad de la IA y del entrenador es una aproximación Monte Carlo.
- No se implementan antes, straddles, bomb pots, time bank ni rabbit hunt.
- La mesa admite de 3 a 5 rivales IA (4 a 6 jugadores).
- El replay y la lista de últimas manos son de la sesión actual; el stack y las estadísticas sí persisten.
- Los rangos de la IA son manos aleatorias, no rangos ponderados por posición y acción.
- Si el navegador bloquea `localStorage` en `file://`, no habrá persistencia entre recargas.

---

## Accesibilidad y responsive

- Controles con etiquetas y estados `disabled` coherentes.
- Navegación por teclado para acciones, modales y replay.
- Respeto a `prefers-reduced-motion`.
- Mesa y paneles adaptados a escritorio, tablet y móvil.
- Cartas con etiquetas accesibles y colores con contraste sobre fondo oscuro.

---

## Ideas para seguir ampliando

- Rangos de apertura por posición y modelado de texturas de board.
- Historial persistente de manos y exportación/importación.
- Más modos: sit & go con mesas múltiples, zoom, retos diarios.
- Gráficos por sesión, por modo y por posición.
- Sonidos y animaciones de reparto opcionales.
- Web Worker para simulaciones de equidad más largas.
- Tests de integración visual con Playwright o Cypress.

---

Hecho para practicar, aprender y experimentar con reglas de poker sin arriesgar dinero real.

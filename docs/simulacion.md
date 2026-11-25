# Simulación

Referencia del motor del juego en `shared/`. El combate tiene su propio documento:
[combate.md](combate.md).

Los valores salen de los archivos de datos de [`shared/src/data/`](../shared/src/data/); si cambian
allí, este documento queda desactualizado.

## Principios

- **Ticks:** 1 tick = 1 hora de juego.
- **Servidor autoritativo:** el cliente solo envía órdenes y muestra lo que recibe.
- **Determinismo:** la única fuente de azar es el RNG con semilla guardado en `GameState.rng`.
  Misma semilla y mismas órdenes dan el mismo resultado.
- **Serializable:** el estado es JSON puro (sin `Map`, `Set`, clases ni funciones).
- **API pública:**
  - `createGame(scenario, seed, config?)`: crea la partida. `config` es la configuración de la
    partida (por ahora `maxTick`; por defecto, 60 días).
  - `simulate(state, orders, ticks)`: devuelve `{ state, events }` sin mutar la entrada.
  - `validateOrder(state, nationId, order)`: comprueba una orden.
  - `viewFor(state, nationId)`: el estado filtrado para una nación.

## Estado

| Parte       | Contenido                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GameState` | `tick`, `rng`, `nations`, `provinces`, `armies`, `nextId` (contador de ids generados), `diplomacy` (relaciones, armisticios y propuestas), `config`, `shipments` (envíos en camino), `result` (null mientras la partida sigue) |
| `Nation`    | bando, `capitals`, `resources`, `queues` (colas de acciones), `economy` (balance del tick), `techs`, `reputation`, `expectations`, `eliminatedAt`, `baseline`, `warStats`, `aid`, `indicators`, `history`                      |
| `Province`  | dueño, terreno, vecinos (km), `population` (miles), `buildings` (nivel por edificio), `combat`, `capture`, `stability`, `support`, centro y polígono                                                                           |
| `Army`      | dueño, provincia, ruta, unidades, formación, postura, moral, suministro, atrincheramiento, retirada                                                                                                                            |

Los ids generados durante la partida son `a<N>` para las acciones, `p<N>` para las propuestas
diplomáticas y `army-<N>` para los ejércitos, con un solo contador.

## Órdenes

| Orden                                           | Qué hace                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------- |
| `move`                                          | ruta más corta (Dijkstra) por provincias en las que puede entrar (ver Diplomacia) |
| `setFormation` / `setPosture`                   | cambia la formación o la postura                                                  |
| `stop`                                          | cancela el movimiento                                                             |
| `retreat`                                       | retirada a una provincia propia vecina sin combate ([combate.md](combate.md))     |
| `mergeArmies { armyId, otherArmyId }`           | une dos ejércitos propios de la misma provincia                                   |
| `splitArmy { armyId, unitIndexes }`             | separa esas unidades en un ejército nuevo                                         |
| `queueAction { actionType, provinceId?, data }` | encola una acción con duración                                                    |
| `cancelAction { actionId }`                     | cancela una acción encolada                                                       |
| `declareWar { target }`                         | guerra inmediata (rompe antes la alianza si la había)                             |
| `proposeTreaty { treaty, target }`              | propone paz, alianza o armisticio a otra nación                                   |
| `proposeTreaty { treaty: 'switchSide', side }`  | propone a un bando pasarse a él                                                   |
| `respondTreaty { proposalId, accept }`          | acepta o rechaza una propuesta                                                    |
| `sendResources { target, resources }`           | envía recursos a una nación aliada (llegan en 24 ticks)                           |

`simulate` valida las órdenes una a una antes del primer tick. Las inválidas se descartan con un
evento `orderRejected` que incluye el motivo.

## Orden del tick

1. `produce`: empieza el balance del tick y cada provincia suma su producción a su dueño.
2. `markCombats`: marca los combates nuevos y sortea su fortuna. Va antes del suministro para
   que nadie recupere moral en su primer tick de combate.
3. `updateSupply`: red de suministro, nivel de suministro de cada ejército, moral fuera de combate,
   desgaste y reservas de los depósitos.
4. `moveArmies`: retiradas, atrincheramiento y movimiento.
5. `resolveCombat`: daño, moral, retiradas, rendiciones y fin de combate.
6. `resolveConquest`: ocupación de provincias (la conquistada empieza con estabilidad y apoyo bajos).
7. `eliminateNations`: las naciones sin provincias quedan eliminadas.
8. `consumeResources`: mantenimiento de los ejércitos.
9. `payBuildingUpkeep`: mantenimiento de los edificios.
10. `applyFoodShortage`: sin comida baja el apoyo.
11. `applyWarWeariness`: las bajas y las victorias del tick cambian el apoyo.
12. `recoverSociety`: estabilidad y apoyo se recuperan despacio.
13. `cancelLostQueues`: se pierden las colas de las provincias que han cambiado de dueño.
14. `advanceActions`: avanzan las colas y se aplican las acciones terminadas.
15. `deliverShipments`: llegan los envíos de recursos entre aliados.
16. `expireTreaties`: caducan las propuestas y terminan los armisticios (vuelta a la guerra).
17. `recoverReputation`: la reputación se recupera poco a poco.
18. `updateIntelMemory`: memoria de inteligencia de cada nación (lo último visto) e informes.
19. `updateIndicators`: cada 24 ticks, matriz de indicadores y registro diario.
20. `checkGameEnd`: fin por tiempo o victoria anticipada; la partida queda cerrada.

Las órdenes (también las diplomáticas) se aplican antes del primer tick. Un cambio de relación
(y el fin de un armisticio, en el paso 16) se nota en el combate del tick siguiente.

**Por qué las acciones van al final:**

- Una provincia conquistada en este tick ya no completa nada.
- Lo que produce una acción (edificios, unidades) existe desde el tick siguiente: no se mueve,
  combate ni consume en el mismo tick en que aparece.

## Economía

**Recursos:** `money`, `food`, `oil`, `steel` y `manpower`.

### Producción por provincia y tick

```
producción[r] = (TERRAIN_PRODUCTION[terreno][r] · población
                + (r = manpower ? población · 0,1 : 0)
                + producción de los edificios activos)
                · multiplicador de tecnologías · factor de estabilidad
```

El factor de estabilidad es `0,5 + 0,5 · estabilidad / 100` (ver Sociedad).

La población está en miles de habitantes.

| Terreno | Por cada mil habitantes y tick  |
| ------- | ------------------------------- |
| Llanura | food 0,3 · money 0,02           |
| Bosque  | steel 0,1 · money 0,05          |
| Montaña | steel 0,3                       |
| Ciudad  | money 0,2 · steel 0,04          |
| Costa   | food 0,1 · money 0,1 · oil 0,07 |

La mano de obra (0,1 por cada mil habitantes) no depende del terreno. La población todavía no
cambia durante la partida.

### Mantenimiento y escasez

- **Quién paga:** cada tick pagan los ejércitos (paso 7) y después los edificios (paso 8), al
  dueño de la provincia.
- **Los recursos no bajan de 0:** si no alcanza, se paga lo que haya. Un recurso negativo sería
  una deuda que no tiene ninguna regla que la gestione. Recortando a 0, la escasez se nota por sus
  efectos, que son inmediatos y se recuperan solos en cuanto vuelve a haber recursos.
- **Ejército que no puede pagar algún recurso:** pierde 10 de suministro (`shortageSupplyLossPerTick`).
- **Edificio que necesita un recurso que está a 0:** no produce. Se comprueba en el paso 1, con los
  recursos que quedaron al final del tick anterior.
- **Reclutar y construir:** se valida que haya recursos para el coste completo, así que nunca dejan
  nada en negativo.

### Balance (`Nation.economy`)

`income`, `expenses` y `balance` (ingresos − gastos) de cada recurso en el último tick.

- **Ingresos:** la producción.
- **Gastos:** el mantenimiento que se ha pagado de verdad. Si falta un recurso, se anota lo pagado,
  no lo que se debía.
- **Fuera del balance:** los pagos y las devoluciones de acciones (construir, reclutar, cancelar).
  Se hacen al aplicar las órdenes, no durante el tick, y no son un flujo periódico.

## Edificios

Niveles 1 a 3. Los valores de cada nivel son los del nivel completo: no se suman a los de los
niveles anteriores.

| Edificio                | Nivel 1                                               | Nivel 2                      | Nivel 3                      | Efecto                                                    |
| ----------------------- | ----------------------------------------------------- | ---------------------------- | ---------------------------- | --------------------------------------------------------- |
| Fábrica                 | 100 money + 50 steel · 24 t · mant. 1 money           | 150 + 80 · 36 t · 2 money    | 220 + 120 · 48 t · 3 money   | +2/+4/+6 steel y +3/+6/+9 money por tick                  |
| Cuartel                 | 80 money + 20 steel · 24 t · mant. 1 money + 1 food   | 120 + 40 · 36 t · 1,5 + 1,5  | 180 + 60 · 48 t · 2 + 2      | permite reclutar; tiempo ×1 / ×0,8 / ×0,6                 |
| Fortificación           | 60 money + 60 steel · 24 t · mant. 0,5 steel          | 90 + 100 · 36 t · 1 steel    | 130 + 150 · 48 t · 1,5 steel | el defensor recibe ×0,85 / ×0,75 / ×0,65 de daño          |
| Depósito                | 80 money + 30 steel · 24 t · mant. 1 money + 0,5 food | 120 + 50 · 36 t · 1,5 + 0,75 | 170 + 70 · 48 t · 2 + 1      | fuente con reserva 300 / 600 / 1000; rellena 10 / 20 / 30 |
| Oficina de inteligencia | 120 money + 20 steel · 24 t · mant. 1,5 money         | 180 + 40 · 36 t · 2,5 money  | 260 + 60 · 48 t · 3,5 money  | misiones propias +0,1/+0,2/+0,3 y contraespionaje igual   |

- **Fortificación:** su efecto entra en combate como efecto especial generado a partir de los datos
  del edificio, sin cambiar las fórmulas (ver [combate.md](combate.md)).
- **Depósito y puerto:** ver [Suministro](#suministro). El puerto solo se construye en provincias
  con alguna ruta marítima.
- **Provincia conquistada:** los edificios se quedan en la provincia y pasan al nuevo dueño.
- **Oficina de inteligencia:** solo en una capital (`capitalOnly`) y una por nación
  (`onePerNation`, contando las que están en cola en otra provincia); se puede subir de nivel la
  misma. Si una nación llega a tener dos (por conquista), cuenta la de nivel más alto.

## Acciones con duración

Todo lo que tarda en completarse es una acción en una cola.

- **Tipos:** se definen en `ACTION_TYPES` ([`data/actions.ts`](../shared/src/data/actions.ts)):
  - la cola en la que van: de provincia, global de investigación o global de inteligencia;
  - el coste y los ticks fijos, si los tiene;
  - los requisitos.
- **Manejadores:** cada tipo tiene uno en `ACTION_HANDLERS`
  ([`actions/handlers.ts`](../shared/src/actions/handlers.ts)):
  - `validateData`: valida los datos propios del tipo, que llegan de la red;
  - `cost` y `ticks`: opcionales, cuando dependen de esos datos;
  - `complete`: el efecto al terminar.
- **Añadir un tipo:** su entrada en `ActionPayloads`, en `ACTION_TYPES` y en `ACTION_HANDLERS`. El
  sistema de colas no se toca.
- **Colas:** están en la nación (`nation.queues.research`, `nation.queues.intel` y
  `nation.queues.provinces[id]`).
  - La privacidad en `viewFor` es una sola línea.
  - La cola global encaja de forma natural.
  - Al cambiar de dueño una provincia, la cola del antiguo dueño no pasa al nuevo.
- **Encolar:** se valida, en este orden:
  1. que el tipo exista;
  2. que la provincia sea propia;
  3. que la cola no esté llena (5 como máximo, contando la que está en curso);
  4. los requisitos;
  5. los datos;
  6. que haya recursos.

  Después se paga el coste completo.

- **Avance:** cada tick avanza solo la primera acción de cada cola. Al terminar se emite
  `actionCompleted`, se aplica su efecto y la siguiente empieza el tick siguiente.
- **Cancelar:** devuelve el 50 % de lo pagado (`actionRefund`), tanto si la acción está en curso
  como si está en espera.
- **Pérdida de la provincia:** la cola se pierde sin devolución, con el evento `actionsCancelled`.
- **Requisitos:**
  - `provinceTerrain`: la provincia tiene uno de esos terrenos;
  - `building`: la provincia tiene ese edificio con al menos ese nivel;
  - `tech`: la nación tiene esa tecnología completada.

Los requisitos están en [`actions/requirements.ts`](../shared/src/actions/requirements.ts).

| Tipo       | Datos                 | Coste y ticks                                                            | Requisito   | Efecto                                          |
| ---------- | --------------------- | ------------------------------------------------------------------------ | ----------- | ----------------------------------------------- |
| `noop`     | `{}`                  | 20 money · 3 ticks                                                       | —           | ninguno (pruebas)                               |
| `build`    | `{ building }`        | los del siguiente nivel, contando los que ya están en cola               | —           | sube el edificio un nivel (`buildingCompleted`) |
| `recruit`  | `{ unit, count 1–5 }` | coste de la unidad × número · `recruitTicks` × multiplicador del cuartel | cuartel ≥ 1 | crea las unidades (`unitsRecruited`)            |
| `research` | `{ tech }`            | los de la tecnología (cola global)                                       | —           | completa la tecnología (`techResearched`)       |

Si la unidad o el edificio indica `requiresTech` en sus datos, `recruit` y `build` exigen además
esa tecnología. Los costes de `build` y `recruit` son los efectivos (ver Tecnología).

**Reclutamiento:** al terminar, las unidades se unen a un ejército propio de la provincia que no
esté en retirada, si la provincia no está en combate. Si no hay ninguno así, forman un ejército
nuevo.

## Unidades: movimiento, coste y mantenimiento

Los datos de combate están en [combate.md](combate.md).

| Tipo                                        | km/tick | Visión km | Coste                                      | Coste ponderado | Reclutar | Mantenimiento por tick              |
| ------------------------------------------- | ------- | --------- | ------------------------------------------ | --------------- | -------- | ----------------------------------- |
| Infantería                                  | 4       | 100       | 20 money · 10 food · 10 manpower           | 45              | 12 t     | 0,5 food · 0,1 manpower · 0,1 money |
| Artillería                                  | 3       | 120       | 16 money · 16 steel · 6 manpower           | 49 (×1,1)       | 18 t     | 0,3 steel · 0,2 money · 0,2 food    |
| Blindados                                   | 8       | 100       | 25 money · 22 steel · 13 oil · 10 manpower | 99 (×2,2)       | 24 t     | 1 oil · 0,5 money · 0,2 food        |
| Blindado medio (requiere Blindado mejorado) | 7       | 100       | 32 money · 30 steel · 16 oil · 10 manpower | 124 (×2,8)      | 30 t     | 1,3 oil · 0,6 money · 0,2 food      |

Son los valores base: las tecnologías pueden modificarlos (ver Tecnología).

**Coste ponderado:** `RESOURCE_WEIGHTS` da un valor relativo a cada recurso: money 1, food 1,
manpower 1,5, steel 1,5 y oil 2. Solo lo usa `balance.ts` para comparar ejércitos "a igual coste";
no afecta a la simulación.

## Tecnología

**Árbol** ([`data/techs.ts`](../shared/src/data/techs.ts)): cada tecnología tiene nombre, rama, coste,
ticks, tecnologías previas y una lista de efectos.

| Tecnología            | Rama       | Requiere             | Coste                 | Ticks | Efecto                       |
| --------------------- | ---------- | -------------------- | --------------------- | ----- | ---------------------------- |
| Blindaje mejorado     | militar    | —                    | 150 money · 100 steel | 48    | blindados +10 % hp           |
| Artillería de campaña | militar    | —                    | 150 money · 80 steel  | 48    | artillería +10 % daño        |
| Blindado mejorado     | militar    | Blindaje mejorado    | 280 money · 170 steel | 72    | desbloquea el blindado medio |
| Producción en cadena  | industrial | —                    | 200 money · 60 steel  | 48    | −10 % coste de reclutar      |
| Refinado              | industrial | —                    | 150 money · 60 steel  | 48    | +15 % producción de oil      |
| Fábricas mejoradas    | industrial | Producción en cadena | 220 money · 80 steel  | 60    | +10 % producción de steel    |

**Tipos de efecto:** el árbol crece solo con datos.

- `unlockUnit` / `unlockBuilding`: desbloquea una unidad o un edificio. La unidad o el edificio
  también lo indica en sus datos (`requiresTech`), que es lo que se comprueba; un test verifica
  que las dos partes coinciden.
- `unitStat`: multiplica `speed`, `hp`, `defense`, `damage` (opcionalmente solo contra una clase
  de armadura) o `upkeep` de un tipo de unidad.
- `production`: multiplica toda la producción de un recurso.
- `cost`: multiplica el coste de reclutar (todas las unidades o una) o de construir (todos los
  edificios o uno).

**Valores efectivos** ([`techs.ts`](../shared/src/techs.ts)): son los datos base más los efectos de
las tecnologías de la nación. Es lo único que lee los stats y costes base.

| Función                | La usan                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `unitStats`            | combate, movimiento, persecución, mantenimiento, desgaste, visión, creación de unidades y tiempo de reclutamiento |
| `unitCost`             | reclutar                                                                                                          |
| `buildingCost`         | construir                                                                                                         |
| `productionMultiplier` | producción de las provincias                                                                                      |

- **Caché de `unitStats`:** se memoriza por conjunto de tecnologías. Solo cambia al completar una
  investigación. Medido antes de cachear: con todas las tecnologías, un combate de 20 contra 20
  unidades durante 1000 ticks pasaba de 71 a 168 ms. Con la caché tarda 99 ms, y cada llamada
  baja de 4,5 a 0,5 µs.
- **La caché no forma parte del estado:** es una memoización de datos constantes y no afecta al
  determinismo. Sin tecnologías se usa el dato base directamente.

**Investigación:**

- **Cola:** la acción `research` va en la cola global; se investiga una tecnología a la vez.
- **Se rechaza** si la tecnología ya está completada, si ya está en la cola o si falta alguna
  previa sin completar (que esté en cola no basta).
- **Al completar:**
  - la tecnología se añade a `nation.techs`;
  - se emite `techResearched`;
  - si sube el hp de una unidad, las unidades existentes de ese tipo conservan su proporción de
    vida (su fuerza se multiplica igual).

## Diplomacia

**Relaciones** ([`relations.ts`](../shared/src/relations.ts)): la única fuente de verdad sobre si
dos naciones son amigas o enemigas.

- **Funciones:** `relation(state, a, b)` devuelve `war`, `peace` o `alliance`; los helpers son
  `atWar`, `isAllied` y `canEnter`. Una nación consigo misma cuenta como aliada.
- **Quién las usa:** combate, persecución, conquista, movimiento, rutas, retirada, suministro,
  visión y defensa en terreno propio.
- **Cómo se guardan:** en `diplomacy.relations`, con una entrada por par de naciones (clave
  simétrica `a|b` con los ids ordenados).
- **Bandos:** cada nación tiene un bando (`allies`, `axis` o `neutral`). Al empezar hay alianza
  dentro del bando, guerra con el contrario y paz con las neutrales. Después, lo que cuenta son las
  relaciones; el bando solo decide quién vota un cambio de bando.

**Efectos:**

- **Combate:** solo entre naciones en guerra. Ejércitos en paz o aliados conviven en una provincia.
- **Paso:** un ejército entra en provincias sin dueño, propias, aliadas o de naciones en guerra.
  No en las de una nación en paz (sin derecho de paso), por ejemplo una neutral. "Sin dueño" no es
  lo mismo que "de una nación neutral".
- **Visión y suministro:** compartidos entre aliados.
- **Defensa en terreno propio y fortificación:** también la recibe un aliado del dueño.

**Tratados** ([`diplomacy.ts`](../shared/src/diplomacy.ts), datos en
[`data/diplomacy.ts`](../shared/src/data/diplomacy.ts)):

| Tratado      | Requisito                                             | Efecto                                                                              |
| ------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `peace`      | guerra o armisticio                                   | paz permanente; los ejércitos en territorio del otro se retiran                     |
| `armistice`  | guerra, sin espera                                    | paz durante 72 ticks; al terminar vuelven a la guerra salvo que firmen la paz antes |
| `alliance`   | paz sin armisticio, sin enemigos en la otra coalición | alianza                                                                             |
| `switchSide` | otro bando con miembros                               | ver abajo                                                                           |

- **Propuestas:** caducan a los 24 ticks. Se rechaza proponer a uno mismo, una propuesta igual ya
  pendiente (en cualquier dirección) y lo que no cumple el requisito. Al aceptar se vuelve a
  comprobar el requisito.
- **Espera del armisticio:** cuando termina un armisticio (o se rompe), las dos naciones no pueden
  proponerse otro durante `DIPLOMACY.armisticeCooldownTicks` (72 ticks); la paz, sí.
  `diplomacy.armisticeEnded` guarda cuándo terminó el último de cada par (público).
- **Coherencia de alianzas:** ninguna coalición contiene dos naciones enemigas (en guerra o en
  armisticio).
  - No se forma una alianza si alguien de la coalición de una es enemigo de alguien de la coalición
    de la otra (al proponer y al aceptar).
  - Declarar la guerra rompe tus alianzas con los aliados que siguen unidos al objetivo (evento
    `allianceBroken` con `reason: 'war'`, −20 de reputación cada una).
  - Al cambiar de bando, si el nuevo bando está aliado con enemigos de la nación, se rompen esas
    alianzas (`reason: 'switchSide'`, sin más penalización).
- **`declareWar`:** inmediata. Si eran aliadas, primero se rompe la alianza; si había armisticio,
  se rompe.
- **Cambio de bando (`switchSide`):** la propuesta va al bando y cada miembro responde. Si acepta
  más de la mitad de sus miembros actuales, la nación:
  - rompe sus alianzas y queda en guerra con sus antiguos aliados;
  - se alía con las naciones de su nuevo bando;
  - retira sus ejércitos que estén en territorio de antiguos aliados;
  - pierde 20 de moral en todos sus ejércitos y 25 de reputación.

  Si la mayoría ya no es posible, la propuesta queda rechazada.

**Rutas tras un cambio de relación** (`reviewRoutes`): después de cada tratado, declaración o
cambio de bando:

- **Está en territorio prohibido:** el ejército se retira (con la retirada de combate) a la
  provincia propia más cercana. Puede cruzar el territorio del que sale; si no hay camino, se queda
  parado.
- **Su ruta pasa por una provincia prohibida:** se recalcula hasta el mismo destino; si no hay
  camino, se detiene en su provincia actual.
- **Evento:** `armyRerouted`, con resultado `withdrawing`, `stranded`, `rerouted` o `stopped`.

**Reputación** (0–100, pública, inicial 80):

| Acción                                    | Reputación       |
| ----------------------------------------- | ---------------- |
| Declarar la guerra a quien estaba en paz  | −15              |
| Romper una alianza (declarando la guerra) | −20 − 15         |
| Romper un armisticio                      | −15              |
| Cambiar de bando                          | −25              |
| Cada tick                                 | +0,05, hasta 100 |

## Sociedad

Cada provincia tiene **estabilidad** y **apoyo** de la población a su dueño, de 0 a 100. Los datos
están en [`data/society.ts`](../shared/src/data/society.ts).

| Regla                         | Efecto                                                                                             |
| ----------------------------- | -------------------------------------------------------------------------------------------------- |
| Al empezar                    | estabilidad 100, apoyo 90                                                                          |
| Provincia recién conquistada  | estabilidad 20, apoyo 10                                                                           |
| Recuperación (paso 12)        | +0,15 de estabilidad y +0,1 de apoyo por tick, hasta 100                                           |
| Nación sin comida (paso 10)   | −0,5 de apoyo por tick en todas sus provincias                                                     |
| Cansancio de guerra (paso 11) | −0,005 de apoyo por punto de hp perdido en combate; +2 por combate ganado, en todas sus provincias |
| Estabilidad y producción      | × (0,5 + 0,5 · estabilidad / 100): 50 → 75 %, 0 → 50 %                                             |

El combate solo anota sus bajas y resultados en `nation.warStats` (combates ganados y perdidos,
hp perdido y lo pendiente para el cansancio de guerra); sus fórmulas no cambian.

## Ayuda entre aliados

- **Orden:** `sendResources` envía recursos a una nación aliada y viva. Se cobra al enviar (como
  construir o reclutar, queda fuera del balance del tick).
- **Viaje:** el envío viaja en `state.shipments` y llega a los 24 ticks (`AID.deliveryTicks`). No
  usa las colas de acciones, porque en ellas solo avanza la primera acción y los envíos deben
  viajar a la vez.
- **Llegada:** si al llegar siguen siendo aliados, los recursos se suman al destino; si no, se
  pierden.
- **Eventos:** `resourcesSent`, `resourcesDelivered` y `shipmentLost`.
- **Historial:** `nation.aid` guarda lo enviado y lo recibido de los últimos 168 ticks
  (`AID.historyTicks`).

## Indicadores y puntuación

**Matriz:** 4 aspectos × 3 dimensiones ([`indicators.ts`](../shared/src/indicators.ts), pesos en
[`data/scoring.ts`](../shared/src/data/scoring.ts)). Cada celda vale de 0 a 100 y la calcula su
propia función. "Respecto al inicial" se puntúa como 100 · r / (r + 1), con r = actual / inicial:
igual → 50, el doble → 67, nada → 0.

| Aspecto     | Fuerza                                                                                                            | Social                                                                         | Suministro                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Militar     | poder de los ejércitos respecto al inicial (0,7) y control: combates ganados frente a perdidos (0,3)              | moral media ponderada por fuerza                                               | suministro medio ponderado por fuerza                                                                                |
| Territorial | provincias (0,5) y población (0,5) respecto a las iniciales                                                       | estabilidad y apoyo medios ponderados por población                            | % de sus provincias alcanzadas por la red de suministro                                                              |
| Económico   | balance del último tick frente a los ingresos (0,4) y capacidad productiva respecto a la inicial (0,6)            | escasez: −1/5 por recurso a 0, −1/10 por recurso con menos de un día de gastos | acceso: producción frente a consumo de cada recurso, × la parte de la producción de provincias alcanzadas por la red |
| Geopolítico | aliados (hasta 3 = 100) (0,5) y peso de la coalición (sus provincias sobre las de todas las naciones vivas) (0,5) | reputación                                                                     | ayuda enviada + recibida en la ventana (500 ponderado = 100)                                                         |

- **Poder de un ejército:** el coste base ponderado (`RESOURCE_WEIGHTS`) de cada unidad por su
  fracción de vida. Se usa el coste sin tecnologías, para que abaratar la producción no baje el
  poder. `RESOURCE_WEIGHTS` ya no solo lo usa `balance.ts`: también los indicadores. No afecta a
  la simulación, solo a la puntuación.
- **Referencias iniciales:** `nation.baseline` (poder, provincias, población y producción) se
  calcula en `createGame`.
- **Recálculo:** los indicadores se recalculan cada 24 ticks (`SCORING.intervalTicks`) y se guarda
  un registro por día en `nation.history`, con las 12 celdas y la puntuación (también el día 0).
- **Puntuación:**
  - cada aspecto es la media ponderada de sus 3 celdas;
  - el total es la media ponderada de los aspectos (militar 0,3, territorial 0,3, económico 0,2,
    geopolítico 0,2);
  - la **puntuación relativa** compara cada aspecto con las expectativas de la nación
    (`nation.expectations`, datos del escenario) con los mismos pesos: 100 = cumple lo esperado.
    Así una nación pequeña con buen resultado puede superar a una grande con un resultado
    mediocre.
- **Día 0:** todavía no hay economía del tick anterior. El balance puntúa 50, y el primer día la
  fuerza económica sube a ~66.

## Eliminación y fin de partida

**Eliminación** (paso 7): una nación sin provincias queda eliminada (`eliminatedAt`).

- Sus ejércitos se rinden.
- Se cancelan sus colas, sus envíos y sus propuestas; sus votos en cambios de bando dejan de
  contar.
- Deja de contar como aliada (`alliesOf`), en las votaciones y en las coaliciones.
- No puede enviar órdenes, ni recibir declaraciones o propuestas.
- Conserva sus últimos indicadores.
- Evento: `nationEliminated`.

**Fin de partida** (paso 19, [`endgame.ts`](../shared/src/endgame.ts)):

- **Por tiempo:** al llegar a `config.maxTick`.
- **Victoria anticipada:**
  - por capitales: una coalición controla 3 capitales de otras naciones (`ENDGAME.capitalsToWin`);
  - por alianza total: todas las naciones vivas están en una coalición y no hay ninguna guerra.
- **Coaliciones:** grupos de naciones vivas conectados por alianzas.
- **Coalición ganadora:** la que consiguió la victoria por capitales; en los demás casos, la de
  mayor puntuación relativa media.
- **Naciones no jugables** (`playable: false` en el escenario; sin indicar, jugable): menores y
  neutrales que lleva la IA. Cuentan para todas las reglas (también para la coalición ganadora),
  pero no pueden ser el mejor jugador ni aparecen en el ranking.
- **Mejor jugador:** la nación jugable de mayor puntuación relativa dentro de la coalición
  ganadora (null si no tiene ninguna).
- **Al terminar:**
  - se recalculan los indicadores;
  - se guarda `state.result`: motivo, coaliciones con su puntuación, ganadores, mejor jugador y
    ranking de jugadores (jugables vivas por puntuación relativa; después las eliminadas, la última
    eliminada primero);
  - se emite `gameEnded`.
- **Estado cerrado:** con `result` puesto, `simulate` no avanza y `validateOrder` rechaza todas
  las órdenes.

## Ejércitos

- **Unir (`mergeArmies`):** dos ejércitos propios en la misma provincia, ninguno en retirada y sin
  combate.
  - Moral y suministro: la media ponderada por fuerza.
  - Formación, postura y atrincheramiento: los del ejército que recibe.
- **Separar (`splitArmy`):** índices válidos y sin repetir, dejando al menos una unidad y sin
  combate. El ejército nuevo tiene la misma moral, suministro, formación, postura y
  atrincheramiento, y empieza quieto.

## Movimiento

- **Velocidad (km/tick):** `velocidad de la unidad más lenta · formación.speed · TERRAIN[provincia a la que entra].speed`.

  | Terreno   | Llanura | Bosque | Montaña | Ciudad | Costa |
  | --------- | ------- | ------ | ------- | ------ | ----- |
  | Velocidad | 1       | 0,7    | 0,5     | 0,9    | 0,9   |

- **Trabado:** un ejército con ejércitos en guerra con su nación combatiendo en su provincia no se
  mueve, salvo que esté en retirada.
- **Por dónde:** solo por provincias en las que puede entrar (ver Diplomacia).
- **Llegada:** al llegar a una provincia el progreso vuelve a 0; los km sobrantes se pierden.

## Suministro

Datos en [`data/supply.ts`](../shared/src/data/supply.ts) (y depósito y puerto en
`data/buildings.ts`); cálculo en [`supply.ts`](../shared/src/supply.ts); paso del tick en
[`rules/supply.ts`](../shared/src/rules/supply.ts). `npx tsx shared/scripts/supply.ts [tick]`
muestra, para el escenario de prueba, la fuente, la ruta, el coste, el cuello de botella y el
suministro de cada ejército.

- **Fuentes:** las capitales de la nación y de sus aliados (ilimitadas) y los depósitos con reserva,
  siempre que estén en manos del grupo. Perder una capital no corta lo que depende de otra.
- **Red compartida:** las naciones con el mismo conjunto de aliados comparten red. Se calcula una vez
  por grupo y tick, con una búsqueda de coste mínimo desde todas las fuentes a la vez (Dijkstra
  multi-fuente; empates por id, así que es determinista).
- **Por dónde pasa:** por provincias propias o aliadas. Una provincia enemiga corta la ruta.
- **Por tierra:** entrar en una provincia cuesta `km / 100 × coste del terreno × multiplicador de
la infraestructura`. Su capacidad es `capacidad de la infraestructura × multiplicador del
terreno`.

  | Infraestructura | Capacidad | Coste × |     | Terreno | Capacidad × | Coste × |
  | --------------- | --------- | ------- | --- | ------- | ----------- | ------- |
  | 0               | 5         | 1,5     |     | llanura | 1           | 1       |
  | 1               | 10        | 1       |     | bosque  | 0,75        | 1,5     |
  | 2               | 20        | 0,75    |     | montaña | 0,5         | 2       |
  | 3               | 30        | 0,5     |     | ciudad  | 1,5         | 0,8     |
  |                 |           |         |     | costa   | 1           | 1       |

- **Disputada:** una provincia en combate o con un ejército en guerra con alguien del grupo tiene
  ×0,25 de capacidad.
- **Por mar:** las rutas marítimas son del mapa (`Scenario.seaRoutes`, con su distancia). Se usan si
  los dos extremos son del grupo y tienen puerto. Cuestan `km / 100 × 0,5` y su capacidad es la del
  puerto de menor nivel (4 / 8 / 12, menos que la tierra). Nadie las puede cortar todavía:
  `seaRouteFactor` es el punto de extensión para submarinos y flotas (un multiplicador de capacidad,
  0 la corta).
- **Ruta de un ejército:** hasta su provincia si está en la red, o un último paso desde una vecina
  de la red (así quien ataca una provincia fronteriza sigue abastecido). El cuello de botella son
  los tramos que atraviesa el suministro antes de llegar: las provincias de la ruta salvo la del
  ejército, y las rutas marítimas.
- **Fórmula:** la demanda de un ejército es su número de unidades.
  - distancia = `1` si el coste es ≤ 3; si no, `1 − 0,1 × (coste − 3)` (0 a partir de 13);
  - capacidad = `min(1, capacidad / carga)` de su peor tramo, donde la carga es la suma de las
    demandas de todos los ejércitos del grupo que pasan por él;
  - depósito = `min(1, reserva / lo que le piden)` si la fuente es un depósito;
  - objetivo = `100 × distancia × capacidad × depósito`.
- **Ejemplo:** 8 infanterías en llanura-norte, abastecidas desde capital-azul por puerto-norte con
  infraestructura 0 en puerto-norte y en llanura-norte.
  - Coste: entrar en puerto-norte (120 km, costa) `1,2 × 1 × 1,5 = 1,8`; en llanura-norte (110 km,
    llanura) `1,1 × 1 × 1,5 = 1,65`. Total 3,45 → distancia `1 − 0,1 × 0,45 = 0,955`.
  - Cuello de botella: puerto-norte, capacidad `5 × 1 = 5` para una carga de 8 → `0,625`.
  - Objetivo: `100 × 0,955 × 0,625 ≈ 59,7`.
- **Saturación:** reparto proporcional. Todos los ejércitos que pasan por un tramo saturado reciben
  la misma fracción (`capacidad / carga`), sin importar el orden ni quién llegó antes. Un ejército
  cuenta con toda su demanda en cada tramo de su ruta, aunque otro tramo ya lo limite: es más
  sencillo y nunca entrega de más.
- **Cada tick** el suministro del ejército recorre un 20 % de la distancia a su objetivo (a menos
  de 1, lo alcanza): sin red, de 100 a 0 en 22 ticks (antes, 20 con −5 fijos).
- **Efectos (sin cambios):** con objetivo > 0, `+3` de moral fuera de combate; sin él, `−1` de moral
  por tick y, con suministro 0, cada unidad pierde un 1 % de su hp máximo por tick.
- **Depósitos:** reserva de 300 / 600 / 1000 según el nivel. Cada unidad que se abastece de uno
  gasta 1 por tick. Se rellena 10 / 20 / 30 por tick solo si está conectado con una capital del
  grupo de su dueño (sin pasar por depósitos). Sin reserva deja de ser fuente: un grupo aislado
  con un depósito aguanta hasta vaciarlo.
  - Uno nuevo empieza vacío; los del escenario, llenos. Al conquistarlo, la reserva pasa al nuevo
    dueño.
  - Eventos: `depotIsolated` al dejar de estar conectado, y `depotEmpty` al vaciarse estando
    aislado (conectado se rellena en cada tick, y avisar sería ruido).
- **Infraestructura:** acción `buildInfrastructure` (cola de la provincia) para subir un nivel:
  60 money + 20 steel · 24 t, 100 + 40 · 36 t y 160 + 70 · 48 t. Al ser conquistada, la provincia
  pierde un nivel.

## Conquista

Una provincia pasa al ocupante tras 12 ticks seguidos (`captureTicks`) con estas condiciones:

- sin combate, y sin ejércitos de naciones en guerra entre sí;
- la provincia **no tiene dueño**, o su dueño está **en guerra** con el ocupante. La de un aliado o
  la de una nación en paz (por ejemplo, una neutral) no se conquista nunca.

**Ocupante:** si hay ejércitos de varias naciones aliadas, conquista la de más fuerza total en la
provincia (empate: menor id).

Los ejércitos en retirada ni ocupan ni impiden la ocupación. La provincia conquistada pierde un
nivel de infraestructura.

## Visión y `viewFor`

- **Qué ve una nación ahora:** comparte visión con sus aliados. Ve sus provincias y las de sus
  aliados, y las vecinas a 100 km o menos, más las provincias de sus ejércitos y de los ejércitos
  aliados, y las vecinas dentro de su alcance de visión. Además, las provincias de sus
  reconocimientos vigentes.
- **Lista de lo permitido:** `viewFor` construye cada vista campo a campo; nunca copia el estado y
  quita lo privado, así que un campo nuevo no se filtra por descuido.
- **De sí misma ve todo:** recursos, balance, colas (también investigación e inteligencia),
  tecnologías, indicadores, histórico, estadísticas de guerra, ayuda e informes de inteligencia.
  El árbol tecnológico son datos públicos (`TECHS`).
- **De las demás naciones** (`NationView`): nombre, bando, capitales, reputación, expectativas y
  `publicScore` (puntuación total y aspecto geopolítico). Los indicadores completos solo con un
  robo de inteligencia vigente. Nunca recursos, colas, tecnologías, balance, histórico, ayuda,
  memoria ni informes.
- **Provincias** (`ProvinceView`): el mapa es público (dueño, terreno, población). Además:
  - `visibility`: `visible` (se ve ahora), `lastKnown` (se recuerda) o `unknown`, con `seenAt`;
  - edificios si se ve, o los recordados;
  - combate: solo qué naciones combaten, sin su fortuna, y solo si se ve;
  - estabilidad y apoyo solo de las propias y aliadas.
- **Ejércitos** (`ArmyView`): `visibility` `own`, `visible` o `lastKnown` (con `seenAt`):
  - siempre tamaño aproximado (`size`) y tipo predominante (`mainType`);
  - `detail` (unidades, fuerza, formación, postura, moral): propios, aliados, o con
    reconocimiento vigente (lo recordado conserva el detalle con el que se vio);
  - `full` (ruta, suministro, todo): solo los propios.
- **Diplomacia:** relaciones, armisticios, bandos y reputaciones son públicos. Las propuestas solo
  las ven las implicadas (quien propone, quien recibe y, en un cambio de bando, los miembros del
  bando) y quien tenga una interceptación vigente sobre una de ellas.
- **Suministro** (`supply`): la red de su grupo de aliados (provincias alcanzadas, con su fuente,
  coste y capacidad) y los depósitos propios y aliados con su reserva. La infraestructura de las
  provincias ajenas se ve si se ve la provincia; la reserva de un depósito ajeno, nunca. Las rutas
  marítimas son parte del mapa.
- **Envíos de recursos:** solo los ven el emisor y el destino.
- **Nunca:** el RNG, `nextId`, la fortuna de combate ni nada privado de otra nación. Un test
  recorre recursivamente la vista de cada nación buscando valores y claves prohibidos.
- **Resultado final:** es público (`result`), igual que `config`.

## Inteligencia

Datos en [`data/intel.ts`](../shared/src/data/intel.ts); reglas en
[`intel.ts`](../shared/src/intel.ts) y [`rules/intel.ts`](../shared/src/rules/intel.ts).

- **Memoria** (`nation.intel`, paso 18): de cada provincia y ejército ajeno que se ve, lo último
  visto con su tick (una entrada por provincia y por ejército, así que el tamaño está acotado).
  - Lo visto hace más de `INTEL.memoryTicks` (168, una semana) se olvida.
  - Un ejército recordado cuya provincia se ve ahora y ya no está allí se olvida (se ha movido o
    ha muerto).
  - Los informes de más de `INTEL.reportRetentionTicks` (336) se borran.
- **Precisión a simple vista:** tamaño `small` (≤ 3 unidades), `medium` (≤ 8) o `large`, y el tipo
  con más unidades. El detalle exacto solo de aliados o con reconocimiento.
- **Reconocimiento** (acción `reconnaissance`, cola de inteligencia): 40 money + 10 oil, 6 ticks.
  Revela la provincia y el detalle de sus ejércitos durante 24 ticks. Solo a 250 km o menos (por
  la red de provincias) de territorio propio o aliado. Siempre tiene éxito y no se puede
  descubrir: es observación militar, no espionaje.
- **Misiones de espionaje** (acción `spyMission` con `mission`, `target` y, si hace falta,
  `province`). Se añaden con una entrada en `SPY_MISSIONS` y otra en `MISSION_EFFECTS`:

  | Misión       | Coste                | Ticks | Éxito | Detección | Efecto                                       |
  | ------------ | -------------------- | ----- | ----- | --------- | -------------------------------------------- |
  | `stealIntel` | 60 money             | 12    | 0,6   | 0,25      | ver su matriz de indicadores 72 ticks        |
  | `stealTech`  | 150 money + 30 steel | 36    | 0,3   | 0,4       | una tecnología suya completa                 |
  | `sabotage`   | 100 money + 20 steel | 24    | 0,45  | 0,35      | un edificio de la provincia baja un nivel    |
  | `intercept`  | 50 money             | 12    | 0,55  | 0,2       | ver las propuestas en que participa 72 ticks |

- **Probabilidades:** éxito = base + oficina propia − oficina del objetivo; detección = base −
  oficina propia + oficina del objetivo; ambas entre 0,05 y 0,95. Al terminar se tira primero el
  éxito y luego la detección (dos tiradas del RNG del estado), independientes: se puede fracasar
  sin ser descubierto y tener éxito siéndolo.
- **`stealTech` da la tecnología completa:** no hay progreso parcial de investigación donde sumar
  un porcentaje. Lo compensan el coste, la duración y la baja probabilidad. Elige la primera (en
  orden de datos) que el objetivo tiene, el espía no, y cuyos requisitos el espía cumple. Se acepta
  siempre que el objetivo sea válido (el espía no ve sus tecnologías); si al completarse no hay
  nada que robar, el informe es un fracaso con `findings.nothingFound`.
- **`sabotage`:** la provincia debe ser del objetivo; el edificio se elige con el RNG y uno de
  nivel 1 desaparece. No se comprueba al encargarla que tenga edificios (no se ven si no se ve la
  provincia): si no tiene, el informe lleva `findings.nothingFound`.
- **Validación sin filtraciones:** `validateOrder` solo usa lo que la nación puede ver. Un ejército
  ajeno y una propuesta que no le concierne dan el mismo error que uno inexistente
  (`Ejército desconocido`, `Propuesta desconocida`).
- **Si te descubren:**
  - evento `spyDiscovered` con el nombre del espía;
  - el espía pierde 10 de reputación;
  - si no estaban en guerra, se cancelan las propuestas pendientes entre ambos;
  - si eran aliados, la alianza se rompe y pasan a paz (con la revisión de rutas habitual). Espiar
    a un aliado es posible, pero arriesga la alianza.
- **Informes** (`nation.intelReports`): misión, tick, objetivo, éxito, si fue descubierto, hasta
  cuándo vale lo obtenido (`expiresAt`) y lo obtenido (`findings`). Solo los ve su nación. El
  evento `intelReport` avisa al terminar.

## Escenario de prueba

Una rejilla de 4×3 provincias, una provincia al sur (`capital-gris`) y una isla inalcanzable.

- **Naciones:**
  - aliados: `azul` (con dos capitales; su parte este está separada de la oeste por `rojo`) y
    `verde`;
  - eje: `rojo` y `negro`;
  - neutral y no jugable: `gris`, en paz con todos. Está en el camino corto entre `bosque-sur` y `costa-este`,
    así que nadie puede cruzarla.
- **Sin dueño:** `llanura-central`.

- **Recursos iniciales:** 1000 money, 800 food, 400 oil, 600 steel y 500 manpower cada una.
- **Edificios:** las capitales de azul y rojo tienen cuartel y fábrica de nivel 1. Rojo y verde
  tienen oficina de inteligencia de nivel 1 en su capital (azul no, para comparar). Rojo tiene un
  depósito lleno en bosque-este y puertos de nivel 1 en costa-este y en la isla, unidas por una
  ruta marítima de 150 km.
- **Infraestructura:** 3 en las capitales; 2 en puerto-norte, llanura-norte, costa-este y
  capital-gris; 1 en el resto.
- **Ejércitos:** cuatro de azul (uno, de tres infanterías, de guarnición en capital-azul-este) y
  tres de rojo; uno de dos infanterías en la capital de verde, de negro y de gris.
- **Acciones:** un `noop` ya en cola en cada capital.
- **Tecnología:** azul empieza sin ninguna. Rojo empieza con Producción en cadena e investigando
  Refinado. Ninguna de las dos afecta al combate.
- **Expectativas:**
  - azul y rojo (grandes): militar 78, territorial 76/74, económico 76, geopolítico 50;
  - verde y negro (pequeñas): 72, 72, 74, 46;
  - gris (neutral, sin aliados): 68, 72, 74, 32.

  Al empezar, todas quedan entre 96 y 103 de puntuación relativa.

## Equilibrado por coste

Calculado con `npx tsx shared/scripts/balance.ts`: 40 combates por fila (20 semillas × 2 lados) a
igual coste ponderado. Con un presupuesto de 900 se compran 20 infanterías, 18 artillerías o 9
blindados.

Ventajas de combinar tipos (ver [combate.md](combate.md)):

- **Armas combinadas:** un ejército con 2 o más tipos de unidad hace ×1,15 de daño.
- **Protección:** la artillería recibe ×0,5 de daño si su ejército tiene infantería.

### Tipos puros, provincia neutral (resultado del primero: victorias–empates–derrotas)

| Enfrentamiento | Llanura | Bosque  | Montaña | Ciudad  |
| -------------- | ------- | ------- | ------- | ------- |
| 20 inf vs 9 b  | 17–0–23 | 40–0    | 40–0    | 40–0    |
| 20 inf vs 18 a | 20–3–17 | 20–3–17 | 20–3–17 | 20–3–17 |
| 9 b vs 18 a    | 40–0    | 35–2–3  | 12–0–28 | 26–0–14 |

- **En campo abierto** la infantería está igualada con blindados y con artillería. Los blindados
  aplastan a la artillería sola, como se busca.
- **Fuera de la llanura** los blindados pierden por `TERRAIN.armoredAttack` (0,5–0,7).
- **Con la infantería defendiendo su provincia** contra artillería gana 35–40 en terreno cubierto.

### Asalto a 20 infanterías atrincheradas al máximo con fortificación 2

| Atacante (presupuesto respecto al defensor) | ×1    | ×1,2  | ×1,3  | ×1,5  |
| ------------------------------------------- | ----- | ----- | ----- | ----- |
| Solo infantería                             | 0/40  | 9/40  | 17/40 | 37/40 |
| 2/3 infantería + 1/3 artillería             | 37/40 | 40/40 | 40/40 | 40/40 |
| 2/3 infantería + 1/3 blindados              | 0/40  | 14/40 | 28/40 | 40/40 |

Con artillería se toma una posición fortificada incluso con el mismo presupuesto que el defensor.

### Mixtos contra puros, provincia neutral (victorias del mixto, de 40)

| Mixto             | vs 20 inf (L/B/M/C) | vs 9 b (L/B/M/C)  | vs 18 a (L/B/M/C) |
| ----------------- | ------------------- | ----------------- | ----------------- |
| 13 inf + 3 b      | 28 / 12 / 9 / 11    | 22 / 40 / 40 / 40 | 31 / 18 / 12 / 16 |
| 13 inf + 6 a      | 40 / 40 / 40 / 40   | 23 / 40 / 40 / 40 | 40 / 40 / 40 / 40 |
| 6 inf + 3 b + 6 a | 40 / 30 / 28 / 28   | 17 / 40 / 40 / 40 | 40 / 37 / 31 / 35 |

L/B/M/C: llanura, bosque, montaña y ciudad.

- **Infantería + artillería** gana siempre: el terreno no afecta a la artillería, así que rinde
  igual en todas partes.
- **Mixtos con blindados** quedan igualados fuera de la llanura.

## Rendimiento

`npx tsx shared/scripts/perf.ts` mide `simulate` durante 1000 ticks en el escenario de prueba y en
uno sintético grande (300 provincias, 10 naciones, 100 ejércitos), y el coste de cada paso del
tick. Con la logística: unos 0,24 ms por tick en el de prueba y 2,4 ms en el grande. La visión
y la red de suministro se calculan una vez por conjunto de aliados (los miembros de una alianza
ven lo mismo y comparten red), también al recalcular los indicadores (`createNetworkCache`).

## Bots y partidas completas

Bots en [`shared/src/bots/`](../shared/src/bots/). `decide(view, params, seed)` recibe solo el
`viewFor` de su nación y devuelve órdenes que el servidor acepta si se aplican en ese orden (lleva
la cuenta de recursos, colas y ejércitos que cambia cada orden). Decide cada `thinkEveryTicks`
ticks (6 por defecto), con un desfase por nación. Tres personalidades (agresivo, defensivo,
económico) que solo cambian parámetros (`PERSONALITIES`). `playMatch` juega una partida entera;
las órdenes de cada nación se aplican antes de que decida la siguiente.

`npx tsx shared/scripts/fullgame.ts [--seed 1] [--days 60] [--personalities azul=aggressive,...]`
muestra una partida (resultado, evolución semanal y eventos); con `--games 100`, estadísticas de N
partidas con personalidades al azar. 100 partidas de 60 días tardan unos 85 s (las partidas duran más desde que no terminan tan pronto). El coste es el de los
ticks (unos 0,3 ms con muchos ejércitos) y el de copiar cada vista; `playMatch` avanza su propio
estado con `applyOrders` y `runTick` (sin la copia de `simulate`), y `viewFor` copia solo la vista,
no el estado entero (el histórico diario de todas las naciones la hacía 5 veces más cara).

## Orden canónico

El resultado depende solo del contenido del estado, no del orden de sus claves (que se pierde, por
ejemplo, al guardarlo en `jsonb`). [`canonical.ts`](../shared/src/canonical.ts): `createGame`,
`applyOrders` y `runTick` empiezan ordenando por id todos los registros del estado (naciones,
provincias, ejércitos, relaciones, armisticios, propuestas, colas por provincia, memoria de
inteligencia, edificios y fortuna del combate); si ya lo están, no se toca nada. Así todos los
recorridos (producción, consumo, combate, tiradas del RNG, empates) van en orden de id. `viewFor`
también devuelve sus registros en orden de id, y los bots deciden en orden de id de nación. Un test
desordena todas las claves del estado en varios momentos de una partida con bots y comprueba que el
resultado es idéntico.

## Eventos por nación

`eventsFor(state, nationId, events)` ([`events.ts`](../shared/src/events.ts)) devuelve los eventos
que la nación puede conocer, con una lista de lo permitido por tipo (un tipo nuevo no compila sin su
regla), con la misma frontera que `viewFor` y lo que ve en `state` (el estado tras el avance):

- privados (órdenes rechazadas, acciones, investigación, informes): solo los suyos;
- ejércitos: los suyos y los de sus aliados, y los que ocurren donde ve; suministro y desvíos de
  ruta, solo suyos y de aliados;
- construcción, infraestructura y reclutamiento: los suyos y los de provincias que ve;
- combates: donde ve o si combate un amigo;
- propuestas (también rechazadas y caducadas, que llevan la propuesta): como en `viewFor`;
- ayuda: emisor y receptor; espionaje descubierto: espía y objetivo;
- públicos: guerras, tratados, cambios de bando, alianzas rotas, conquistas, eliminaciones y fin.

## Pendiente

- **Infantería + artillería:** es demasiado fuerte fuera de la llanura (40 de 40 contra la
  infantería pura en terreno cubierto).
- **Población:** no crece ni cambia.
- **Mar:** las rutas marítimas no se pueden cortar (faltan submarinos y flotas).

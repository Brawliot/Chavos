# Combate

Reglas de combate tal como están en `shared/`. El resto del motor (orden del tick, economía,
suministro, movimiento, acciones) está en [simulacion.md](simulacion.md).

Los valores salen de [`shared/src/data/rules.ts`](../shared/src/data/rules.ts),
[`shared/src/data/units.ts`](../shared/src/data/units.ts) y
[`shared/src/data/buildings.ts`](../shared/src/data/buildings.ts); si cambian allí, este documento
queda desactualizado. La lógica está en
[`shared/src/rules/combat.ts`](../shared/src/rules/combat.ts). Las fórmulas están cerradas.

El combate ocurre en los pasos 2 (`markCombats`) y 5 (`resolveCombat`) del tick.

## Estado relevante

- `Army.morale` y `Army.supply`: 0–100.
- `Army.entrenchment`: 0–1, nivel de atrincheramiento.
- `Army.retreat`: `null` o `{ ticks }`, los ticks desde que empezó la retirada.
- `Province.combat`: `null` o `{ fortune: { [nación]: factor } }`, el combate en curso; las
  claves son las naciones participantes.

## Daño

Solo combaten naciones **en guerra** (`atWar`, ver [simulacion.md](simulacion.md)): ejércitos en
paz o aliados conviven en una provincia sin combatir. El combate empieza cuando en una provincia
hay ejércitos que no se retiran de dos naciones en guerra, y termina cuando ya no quedan; el evento
`combatEnded` lleva `winners`, las naciones participantes que siguen allí combatiendo.

Cada tick todos disparan a la vez: se calcula todo el daño y después se aplica. Solo atacan los
ejércitos que no están en retirada. Cada uno reparte su daño por igual entre todas las unidades de
naciones en guerra con la suya que son objetivo: las que combaten y las que están en los primeros
`pursuitTicks` (3) ticks de retirada (solo persiguen las naciones en guerra con el que se retira).

Daño de la unidad `u` del ejército `A` a la unidad `t` del ejército `T`:

```
daño = (u.fuerza / hp_u) · F_A · R · L / N · Tb_u · D_u[clase_t]
       · Ef_hecho(A → t) · Ef_recibido(T ← u) · K_T · P(A, T) / (1 + defensa_t / 10)
```

| Término                   | Significado                                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `F_A`                     | `formación.attack · postura.attack · (0,5 + moral/200) · (0,5 + suministro/200)`                                                                                                                             |
| `R`                       | azar por tick y ejército atacante: uniforme en `[0,9, 1,1]` (`combatRandomness` 0,2)                                                                                                                         |
| `L`                       | fortuna de la batalla de la nación atacante: uniforme en `[0,8, 1,2]`, sorteada al entrar en el combate (por orden de id) y fija hasta que termina; 1 si no hay combate en curso (persecución tras terminar) |
| `N`                       | número total de unidades enemigas objetivo                                                                                                                                                                   |
| `Tb_u`                    | `TERRAIN.armoredAttack` si `u` es blindada; si no, 1                                                                                                                                                         |
| `D_u[clase_t]`            | daño del tipo de `u` contra la clase de armadura de `t`                                                                                                                                                      |
| `Ef_hecho`, `Ef_recibido` | producto de los efectos especiales que se cumplen (ver abajo)                                                                                                                                                |
| `K_T`                     | `formación.damageTaken · postura.damageTaken · terreno_T`                                                                                                                                                    |
| `terreno_T`               | si la nación de `T` o un aliado es dueño de la provincia: `1 − (1 − TERRAIN.damageTaken) · Ef_terreno(T)`; si no, 1                                                                                          |
| `P(A, T)`                 | persecución: si `T` está en retirada, `min(2, velocidad_A / velocidad_T)`; si no, 1                                                                                                                          |

En la formación atrincherada, `attack` y `damageTaken` se aplican según el nivel:
`1 + (valor − 1) · entrenchment`.

La fuerza nunca baja de 0. Las unidades a 0 desaparecen; un ejército sin unidades se destruye.

## Moral, retirada y rendición

- **En combate:** `moral −= 0,25 + % de fuerza perdida en el tick`. También baja durante la
  persecución.
- **Fuera de combate y abastecido:** `+3` por tick.
- **Sin suministro:** `−1` por tick.
- **Retirada automática:** tras el daño, un ejército que combate con moral `< 20` se retira a la
  provincia propia vecina, transitable y sin enemigos combatiendo, más cercana (empate: por id).
  Si no hay ninguna, se rinde y desaparece.
- **Retirada como orden:** el jugador también puede retirarse con la orden
  `{ type: 'retreat', armyId, to? }`. `to` solo puede ser una de esas provincias; sin `to`, se usa
  la más cercana.
- **Al retirarse:** pasa a columna, pierde el atrincheramiento, no hace daño, no cuenta para el
  combate, no queda trabado y solo acepta otra orden de retirada. Recibe daño de persecución
  durante 3 ticks. Al llegar a su destino deja de estar en retirada.
- **Fin del combate:** termina cuando a un bando solo le quedan ejércitos en retirada (o ninguno),
  y gana el otro (`winner: null` si no queda nadie combatiendo). Se borra `Province.combat`.

## Atrincheramiento

- Sube `1/12` por tick si el ejército está quieto, en formación atrincherada y su provincia no
  está en combate.
- En combate se mantiene.
- Si se mueve, cambia de formación o se retira, vuelve a 0.

## Suministro en combate

El suministro (ver [simulacion.md](simulacion.md)) solo entra en el combate por el factor
`(0,5 + suministro/200)` del ataque: la mitad con suministro 0.

## Tablas

### Unidades

| Tipo           | hp  | Defensa | Clase        | vs sin blindaje | vs blindado | vs aéreo | vs naval | vs edificio |
| -------------- | --- | ------- | ------------ | --------------- | ----------- | -------- | -------- | ----------- |
| Infantería     | 100 | 2       | sin blindaje | 3               | 2,5         | 0,5      | 0        | 1           |
| Blindados      | 150 | 4       | blindado     | 6               | 4           | 0        | 0        | 2           |
| Artillería     | 80  | 1       | sin blindaje | 5               | 2           | 0        | 1        | 6           |
| Blindado medio | 200 | 5       | blindado     | 7               | 5,5         | 0        | 0        | 2,5         |

Son los valores base. El combate usa los stats efectivos de cada nación (`unitStats`): base más
los efectos de sus tecnologías, por ejemplo +10 % de hp de los blindados. Las fórmulas no
cambian; `hp_u`, `D_u` y `defensa_t` son esos valores efectivos.

La velocidad, la visión, el coste y el mantenimiento están en [simulacion.md](simulacion.md).

### Terreno

| Terreno | Daño recibido del defensor | Ataque de blindados |
| ------- | -------------------------- | ------------------- |
| Llanura | 1                          | 1,2                 |
| Bosque  | 0,8                        | 0,7                 |
| Montaña | 0,6                        | 0,5                 |
| Ciudad  | 0,7                        | 0,6                 |
| Costa   | 0,9                        | 1                   |

### Formaciones

| Formación    | Velocidad | Ataque | Daño recibido | Papel                                         |
| ------------ | --------- | ------ | ------------- | --------------------------------------------- |
| Línea        | 1         | 1      | 1             | referencia                                    |
| Columna      | 1,5       | 0,7    | 1,3           | marchar; la usan las retiradas                |
| Dispersa     | 0,9       | 0,8    | 0,8           | contra artillería                             |
| Atrincherada | 0,5       | 0,9    | 0,7           | defender una posición preparada (según nivel) |
| Cuña         | 1,1       | 1,3    | 1,2           | romper líneas; vulnerable a artillería        |

### Posturas

Las cuatro tienen la misma relación ataque/daño recibido (1,0). Su ventaja sale de los efectos
especiales.

| Postura  | Ataque | Daño recibido |
| -------- | ------ | ------------- |
| Asalto   | 1,2    | 1,2           |
| Flanqueo | 1,15   | 1,15          |
| Defensa  | 0,8    | 0,8           |
| Mantener | 1      | 1             |

### Efectos especiales (`SPECIAL_EFFECTS`)

Cada efecto es "el ejército con `holder` multiplica `stat` por `multiplier` cuando se cumple
`when`". En `damageDealt` la condición se refiere al objetivo. En `damageTaken` se refiere al
atacante. `terrainBonus` multiplica la reducción de daño por terreno. Si se cumplen varios, se
multiplican.

Condiciones disponibles:

- **Del portador (`holder`):**
  - `formation` y `posture`;
  - `unitType`: solo la unidad del portador que hace o recibe el daño;
  - `defendingBuilding`: su nación o un aliado es dueño de la provincia y esta tiene ese edificio exactamente a
    ese nivel.
- **De la composición de su ejército (`holderArmy`):**
  - `minUnitTypes`: tiene al menos N tipos de unidad distintos;
  - `hasUnitType`: contiene al menos una unidad de ese tipo.
- **Del enemigo (`when`):**
  - `enemyFormation`, `enemyPosture` y `enemyUnitType`;
  - `enemyDefendsBuilding`: el enemigo defiende una provincia suya o aliada con ese edificio, a
    cualquier nivel.

| Quién                                               | Efecto                       | Condición                                             |
| --------------------------------------------------- | ---------------------------- | ----------------------------------------------------- |
| Dispersa                                            | recibe ×0,5                  | atacante artillería                                   |
| Cuña                                                | hace ×1,2                    | objetivo en línea                                     |
| Cuña                                                | recibe ×1,3                  | atacante artillería                                   |
| Defensa                                             | bonificación de terreno ×1,5 | defendiendo provincia propia                          |
| Asalto                                              | hace ×1,3                    | objetivo en flanqueo                                  |
| Flanqueo                                            | hace ×1,3                    | objetivo en defensa                                   |
| Defensa                                             | hace ×1,3                    | objetivo en asalto                                    |
| Flanqueo                                            | hace ×1,35                   | objetivo en formación atrincherada                    |
| Unidades de artillería                              | hacen ×1,5                   | objetivo en formación atrincherada                    |
| Unidades de artillería                              | hacen ×1,5                   | objetivo que defiende una provincia con fortificación |
| Fortificación nivel 1 / 2 / 3                       | recibe ×0,85 / ×0,75 / ×0,65 | su nación o un aliado es dueño de la provincia        |
| Ejército con ≥ 2 tipos de unidad (armas combinadas) | hace ×1,15                   | siempre                                               |
| Unidades de artillería (protección)                 | reciben ×0,5                 | su ejército tiene infantería                          |

La artillería contra un defensor atrincherado en una provincia fortificada hace ×1,5 · ×1,5 =
×2,25.

Los efectos de la fortificación no están escritos a mano: se generan a partir de
`BUILDINGS.fortification` (`defenderDamageTaken` de cada nivel), con la condición
`holder.defendingBuilding`.

Triángulo de posturas: asalto > flanqueo > defensa > asalto. Mantener no gana ni pierde contra
ninguna.

### Constantes (`RULES`)

| Constante                           | Valor                       |
| ----------------------------------- | --------------------------- |
| `retreatMorale`                     | 20                          |
| `combatMoraleLossPerTick`           | 0,25                        |
| `combatMoraleLossPerPercentLost`    | 1                           |
| `moraleRecoveryPerTick`             | 3                           |
| `combatRandomness`                  | 0,2 (±10 % por tick)        |
| `battleFortune`                     | 0,8–1,2 por bando y combate |
| `pursuitTicks` / `pursuitMaxFactor` | 3 / 2                       |
| `entrenchTicks`                     | 12                          |

## Equilibrado actual

Generado con `npx tsx shared/scripts/balance.ts`. Infantería contra infantería en llanura neutral
salvo que se indique. La comparación a igual coste está en [simulacion.md](simulacion.md).

### Posturas (20 semillas × 2 lados = 40 combates, 3 contra 3)

| Postura              | Gana | Empate | Pierde |
| -------------------- | ---- | ------ | ------ |
| asalto vs flanqueo   | 37   | 1      | 2      |
| flanqueo vs defensa  | 37   | 0      | 3      |
| defensa vs asalto    | 37   | 1      | 2      |
| mantener vs asalto   | 18   | 4      | 18     |
| mantener vs flanqueo | 19   | 2      | 19     |
| mantener vs defensa  | 20   | 0      | 20     |

### Superioridad numérica con la postura perdedora (20 contra 23 o 26, 40 combates)

| Enfrentamiento                    | Gana el numeroso | Empate | Gana la postura |
| --------------------------------- | ---------------- | ------ | --------------- |
| 23 flanqueo vs 20 asalto (+15 %)  | 21               | 2      | 17              |
| 26 flanqueo vs 20 asalto (+30 %)  | 37               | 1      | 2               |
| 23 defensa vs 20 flanqueo (+15 %) | 23               | 0      | 17              |
| 26 defensa vs 20 flanqueo (+30 %) | 37               | 0      | 3               |
| 23 asalto vs 20 defensa (+15 %)   | 22               | 1      | 17              |
| 26 asalto vs 20 defensa (+30 %)   | 37               | 1      | 2               |

Una postura correcta vale aproximadamente un +15 % de tropas. Con +30 % gana el más numeroso
salvo mala fortuna (alrededor de 1 de cada 13).

### Otros enfrentamientos (una sola semilla, 3 contra 3)

Con una sola semilla, en los combates igualados manda la fortuna. Para conclusiones de equilibrio
usa las tablas de 40 combates.

| Enfrentamiento                                                                           | Gana                       | Ticks        | Fuerza final               | Notas                                 |
| ---------------------------------------------------------------------------------------- | -------------------------- | ------------ | -------------------------- | ------------------------------------- |
| Infantería defensora vs infantería · bosque / montaña / ciudad                           | defensor                   | 26–29        | 67–77 % vs 42–44 %         | el terreno decide                     |
| Ídem con postura de defensa · bosque / montaña                                           | defensor                   | 30–34        | 72–86 % vs 43–44 %         |                                       |
| Infantería vs 3 blindados · llanura / bosque                                             | blindados                  | 11 / 24      | 15 % / 35 % vs 92 % / 82 % | a igual número, no a igual coste      |
| Blindados vs artillería                                                                  | blindados                  | 7            | 96 % vs 0 %                | la artillería muere en la persecución |
| Artillería + 2 inf vs 3 inf                                                              | artillería                 | 27           | 58 % vs 44 %               |                                       |
| 3 artillería vs inf en línea / dispersa / cuña                                           | art. / inf. / art.         | 18 / 26 / 12 |                            | dispersa contrarresta la artillería   |
| Línea vs atrincherada (nivel 1 / nivel 0)                                                | atrinch. / ninguna ventaja | 35 / 34      | 63 % / ~igual              | atrincherarse sirve si se hace antes  |
| Flanqueo vs atrincherada nivel 1                                                         | flanqueo                   | 30           | 56 % vs 44 %               |                                       |
| Con suministro vs sin suministro                                                         | con suministro             | 18           | 87 % vs 33 %               |                                       |
| Moral 80 vs 40                                                                           | moral 80                   | 8            | 88 % vs 78 %               | se retira pronto, con pocas bajas     |
| 3 inf atrincheradas en defensa (bosque propio) vs 2 blindados en cuña y asalto, moral 80 | infantería                 | 24           | 80 % vs 56 %               |                                       |

**Duración:** los combates duran entre 7 y 43 ticks (0,3–1,8 días de juego).

## Pendiente

- **Unidades aéreas y navales:** las clases de armadura existen, pero no hay unidades que las usen.

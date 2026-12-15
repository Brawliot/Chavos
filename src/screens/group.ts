import { api, errorText, type ChatMessage, type DayResult, type GroupState, type Member } from '../api';
import { gameMeta } from '../games/registry';
import { formatScore } from '../games/sdk';
import { go } from '../router';
import { me } from '../session';
import { avatar, busy, esc, icon, toast, withData, type ScreenCtx } from '../ui';
import { yesterdayCard } from './history';

const PAGE = 50;
const seenKey = (groupId: string) => `chavales:ayer:${groupId}`;

function countdown(endsAt: string): string {
  const s = Math.max(0, Math.floor((new Date(endsAt).getTime() - Date.now()) / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
}

function header(g: GroupState): string {
  // Tú en el centro, el resto repartido a los lados
  const myId = me().id;
  const self = g.members.find((m) => m.id === myId)!;
  const others = g.members.filter((m) => m.id !== myId).slice(0, 4);
  const half = Math.ceil(others.length / 2);
  const ordered = [...others.slice(0, half), self, ...others.slice(half)];
  return `
    <header class="topbar">
      <div class="group-top">
        <button class="icon-btn" data-action="back" aria-label="Volver a grupos">${icon('ti-menu-2')}</button>
        <button class="stack" data-action="info" aria-label="Miembros del grupo">${ordered
          .map((m) => (m.id === myId ? avatar(m, 50, 'me') : avatar(m, 38)))
          .join('')}</button>
        <button class="icon-btn" data-action="history" aria-label="Historial">${icon('ti-history')}</button>
      </div>
      <div class="group-stats">
        <span class="pill pill-gems" title="Tus gemas"><span class="sr-only">Tus gemas: </span>${self.gems} ${icon('ti-diamond')}</span>
        <span class="pill pill-rank" title="Tu puesto"><span class="sr-only">Tu puesto: </span>#${self.rank} ${icon('ti-trophy')}</span>
      </div>
    </header>`;
}

function gameCard(g: GroupState, left: number): string {
  const game = gameMeta(g.gameId);
  return `
    <button class="game-card" data-action="play" style="background:${game.color}">
      <span class="pill corner l">${icon('ti-refresh')} ${left} ${left === 1 ? 'restante' : 'restantes'}</span>
      <span class="pill corner r">${icon('ti-hourglass')} <span data-clock>${countdown(g.endsAt)}</span></span>
      ${icon(game.icon)}
      <span class="game-name">${esc(game.name)}</span>
    </button>`;
}

function attemptsSheet(g: GroupState, left: number): string {
  const game = gameMeta(g.gameId);
  const canPlay = left > 0 && !game.unknown;
  return `
    <div class="sheet-backdrop" data-sheet hidden>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Intentos restantes">
        <button class="sheet-close" data-action="close-sheet">${icon('ti-chevron-down')} Cerrar</button>
        <div class="sheet-count">${left}/${g.attemptsPerDay}</div>
        <div class="sheet-title">Intentos restantes ${icon('ti-clover')}</div>
        <p class="sheet-text">${
          game.unknown
            ? esc(game.description)
            : canPlay
              ? 'Todos tenéis los mismos intentos en cada juego. Suerte.'
              : 'Has gastado tus intentos de hoy. Mañana hay juego nuevo.'
        }</p>
        ${
          canPlay
            ? `<button class="btn btn-primary btn-play" data-action="play-now">${icon('ti-player-play')} Jugar ahora</button>`
            : `<button class="btn btn-secondary" data-action="close-sheet">Volver al grupo</button>`
        }
        ${
          canPlay && !g.me.practiceUsed
            ? `<button class="btn-practice" data-action="practice">${icon('ti-school')} Usar intento de prueba <span>No cuenta para el ranking</span></button>`
            : ''
        }
      </div>
    </div>`;
}

function podium(g: GroupState, results: DayResult[], byId: Map<string, Member>): string {
  if (results.length === 0) return '';
  const game = gameMeta(g.gameId);
  const order = [results[1], results[0], results[2]].filter(Boolean); // 2º, 1º, 3º
  const items = order
    .map((r) => {
      const first = r === results[0];
      return `
        <div class="podium-item ${first ? 'first' : ''}">
          ${first ? `<i class="ti ti-crown crown" aria-hidden="true"></i>` : ''}
          ${avatar(byId.get(r.userId)!, first ? 76 : 60)}
          <span class="pill">${esc(formatScore(game, r.points))}</span>
        </div>`;
    })
    .join('');
  const best = byId.get(results[0].userId)!;
  return `
    <div class="podium">${items}</div>
    <div class="best">
      <small>${icon('ti-laurel-wreath')} Mejor jugador</small>
      <div class="name">${esc(best.username)}</div>
      <div class="pts">${esc(formatScore(game, results[0].points))}</div>
    </div>`;
}

function ranking(g: GroupState, results: DayResult[], byId: Map<string, Member>): string {
  if (results.length === 0) {
    return `<div class="no-results">Nadie ha jugado todavía hoy. Sé el primero.</div>`;
  }
  const game = gameMeta(g.gameId);
  return results
    .map((r, i) => {
      const p = byId.get(r.userId)!;
      const sep = i === 3 ? '<div class="rank-sep"></div>' : '';
      return `${sep}
        <div class="rank-row ${r.userId === me().id ? 'me' : ''}">
          <div class="pos ${i < 3 ? 'p' + (i + 1) : ''}">#${i + 1}</div>
          ${avatar(p, 44)}
          <div class="who"><b>${esc(formatScore(game, r.points))}</b><div>${esc(p.username)}</div></div>
          <div class="meta">
            <span class="pill small pill-attempts" title="Intentos">${r.attempts} ${icon('ti-refresh')}</span>
            <span class="pill small pill-gems" title="Gemas de hoy">+${r.gems} ${icon('ti-diamond')}</span>
          </div>
        </div>`;
    })
    .join('');
}

// Si aún no has jugado hoy, el ranking queda oculto: solo ves quién ha jugado
function lockedRanking(playedBy: string[], byId: Map<string, Member>): string {
  const n = playedBy.length;
  return `
    <div class="locked">
      ${icon('ti-lock')}
      <strong>Juega para ver el ranking de hoy</strong>
      <div class="stack" style="justify-content:center">${playedBy
        .slice(0, 8)
        .map((id) => (byId.get(id) ? avatar(byId.get(id)!, 34) : ''))
        .join('')}</div>
      <small>${n === 1 ? 'Ya ha jugado 1 persona' : `Ya han jugado ${n} personas`}</small>
    </div>`;
}

// ---------- Chat ----------

const timeFmt = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

function dayLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Hoy';
  if (d.toDateString() === yesterday.toDateString()) return 'Ayer';
  return dateFmt.format(d);
}

function messageHtml(m: ChatMessage, byId: Map<string, Member>, prev?: ChatMessage): string {
  const d = new Date(m.createdAt);
  const sep =
    !prev || new Date(prev.createdAt).toDateString() !== d.toDateString()
      ? `<div class="chat-day">${esc(dayLabel(d))}</div>`
      : '';
  const time = `<time datetime="${esc(m.createdAt)}">${timeFmt.format(d)}</time>`;
  const body = m.deleted ? `<i class="deleted">${icon('ti-ban')} Mensaje eliminado</i>` : esc(m.body);
  if (m.userId === me().id) {
    const del = m.deleted ? '' : `<button class="msg-delete" data-delete="${m.id}">${icon('ti-trash')} Borrar</button>`;
    return `${sep}<div class="msg mine" data-id="${m.id}">${del}<div class="bubble" ${m.deleted ? '' : 'data-mine tabindex="0" role="button" aria-label="Tu mensaje. Pulsa para ver la opción de borrar"'}>${body}${time}</div></div>`;
  }
  const p = byId.get(m.userId) ?? { username: 'Ex miembro', color: 0 };
  return `${sep}<div class="msg" data-id="${m.id}">${avatar(p, 28)}<div class="bubble"><small>${esc(p.username)}</small>${body}${time}</div></div>`;
}

// ---------- Pantalla ----------

export function renderGroup(root: HTMLElement, ctx: ScreenCtx, id: string) {
  return withData(
    root,
    ctx,
    () => Promise.all([api.groupState(id), api.messages(id)]),
    ([g, messages]) => {
      const byId = new Map(g.members.map((m) => [m.id, m]));
      const left = Math.max(0, g.attemptsPerDay - g.me.attemptsUsed);
      const results = g.results;

      root.innerHTML = `
        ${header(g)}
        <main class="group-page">
          <div class="day"><small>Día ${g.day}</small><div>Hoy</div></div>
          ${g.lastDay && localStorage.getItem(seenKey(id)) !== g.lastDay.date ? yesterdayCard(g.lastDay, byId) : ''}
          ${gameCard(g, left)}
          ${
            results
              ? `${podium(g, results, byId)}${results.length ? '' : '<div style="height:28px"></div>'}${ranking(g, results, byId)}`
              : g.playedBy.length
                ? lockedRanking(g.playedBy, byId)
                : `<div style="height:28px"></div>${ranking(g, [], byId)}`
          }
          <button class="btn btn-secondary invite-btn" data-action="invite">${icon('ti-user-plus')} ${
            g.members.length === 1 ? 'Invita a tus amigos para empezar' : 'Invitar amigos'
          }</button>
          <div class="chat-label">Chat del grupo</div>
          ${messages.length === PAGE ? '<button class="link-btn older" data-older>Ver mensajes anteriores</button>' : ''}
          <div data-chat aria-live="polite"></div>
        </main>
        <form class="bottombar composer" data-composer>
          <input name="text" placeholder="Mensaje" autocomplete="off" maxlength="500" aria-label="Mensaje" />
          <button type="submit" aria-label="Enviar">${icon('ti-send')}</button>
        </form>
        ${attemptsSheet(g, left)}`;

      // Chat. shown va ordenado de más antiguo a más nuevo
      const chat = root.querySelector<HTMLElement>('[data-chat]')!;
      let shown: ChatMessage[] = [...messages];
      const paintAll = () => {
        chat.innerHTML = shown.map((m, i) => messageHtml(m, byId, shown[i - 1])).join('');
      };
      paintAll();
      /** Mensaje nuevo, o cambio de uno que ya está (por ejemplo, borrado) */
      const upsert = (m: ChatMessage) => {
        const i = shown.findIndex((x) => x.id === m.id);
        if (i >= 0) {
          shown[i] = m;
          paintAll();
        } else if (!shown.length || m.id > shown[shown.length - 1].id) {
          chat.insertAdjacentHTML('beforeend', messageHtml(m, byId, shown[shown.length - 1]));
          shown.push(m);
        }
      };
      const nearBottom = () => window.innerHeight + window.scrollY > document.body.scrollHeight - 160;
      const stopListening = api.onMessage(id, (m) => {
        const stick = nearBottom();
        upsert(m);
        // Alguien que ha entrado después de abrir la pantalla: se recargan los miembros para ver su nombre
        if (!byId.has(m.userId)) {
          api
            .groupState(id)
            .then((fresh) => {
              if (!ctx.alive()) return;
              fresh.members.forEach((x) => byId.set(x.id, x));
              paintAll();
              // También las caras de la cabecera y el botón de invitar
              const tmp = document.createElement('div');
              tmp.innerHTML = header(fresh);
              const stack = root.querySelector('.stack');
              const freshStack = tmp.querySelector('.stack');
              if (stack && freshStack) stack.innerHTML = freshStack.innerHTML;
              const invite = root.querySelector('.invite-btn');
              if (invite && fresh.members.length > 1) invite.innerHTML = `${icon('ti-user-plus')} Invitar amigos`;
            })
            .catch(() => {});
        }
        if (stick) window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
      });

      // Mensajes anteriores, sin mover lo que estás viendo
      const older = root.querySelector<HTMLButtonElement>('[data-older]');
      older?.addEventListener('click', async () => {
        try {
          const page = await busy(older, () => api.messages(id, shown[0]?.id));
          if (!ctx.alive()) return;
          const before = document.body.scrollHeight;
          shown = [...page, ...shown];
          paintAll();
          window.scrollBy(0, document.body.scrollHeight - before);
          if (page.length < PAGE) older.remove();
        } catch (e) {
          toast(errorText(e));
        }
      });

      // Tocar un mensaje tuyo enseña "Borrar"
      chat.addEventListener('click', async (e) => {
        const target = e.target as HTMLElement;
        const del = target.closest<HTMLButtonElement>('[data-delete]');
        if (del) {
          try {
            await busy(del, () => api.deleteMessage(Number(del.dataset.delete)));
            const m = shown.find((x) => x.id === Number(del.dataset.delete));
            if (m) upsert({ ...m, deleted: true, body: '' });
          } catch (ex) {
            toast(errorText(ex));
          }
          return;
        }
        const bubble = target.closest<HTMLElement>('[data-mine]');
        chat.querySelectorAll('.msg.selected').forEach((el) => el !== bubble?.parentElement && el.classList.remove('selected'));
        bubble?.parentElement?.classList.toggle('selected');
      });

      chat.addEventListener('keydown', (e) => {
        const bubble = (e.target as HTMLElement).closest<HTMLElement>('[data-mine]');
        if (!bubble || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        bubble.click();
        bubble.parentElement?.querySelector<HTMLElement>('[data-delete]')?.focus();
      });

      const form = root.querySelector<HTMLFormElement>('[data-composer]')!;
      const input = form.querySelector<HTMLInputElement>('input')!;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        try {
          upsert(await api.sendMessage(id, text));
          window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        } catch (ex) {
          input.value = text;
          toast(errorText(ex));
        }
      });

      // Aviso de intentos
      const sheet = root.querySelector<HTMLElement>('[data-sheet]')!;
      let returnFocus: HTMLElement | null = null;
      const openSheet = () => {
        returnFocus = document.activeElement as HTMLElement | null;
        sheet.hidden = false;
        requestAnimationFrame(() => {
          sheet.classList.add('open');
          (sheet.querySelector<HTMLElement>('.btn') ?? sheet.querySelector<HTMLElement>('button'))?.focus();
        });
      };
      const closeSheet = () => {
        sheet.classList.remove('open');
        setTimeout(() => {
          sheet.hidden = true;
          returnFocus?.focus();
        }, 200);
      };
      sheet.addEventListener('click', (e) => {
        if (e.target === sheet) closeSheet();
      });
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !sheet.hidden) closeSheet();
      };
      document.addEventListener('keydown', onKey);

      const actions: Record<string, () => void> = {
        back: () => go('/'),
        info: () => go(`/grupo/${id}/info`),
        history: () => go(`/grupo/${id}/historial`),
        'dismiss-yesterday': () => {
          if (g.lastDay) localStorage.setItem(seenKey(id), g.lastDay.date);
          root.querySelector('.yesterday')?.remove();
        },
        invite: () => go(`/grupo/${id}/invitar`),
        play: openSheet,
        'close-sheet': closeSheet,
        'play-now': () => go(`/grupo/${id}/jugar`),
        practice: () => go(`/grupo/${id}/jugar?prueba`),
      };
      root.querySelectorAll<HTMLElement>('[data-action]').forEach((el) =>
        el.addEventListener('click', () => actions[el.dataset.action!]()),
      );

      // Cuenta atrás: al llegar a cero ha empezado un día nuevo, se recarga
      const clock = root.querySelector<HTMLElement>('[data-clock]')!;
      const timer = setInterval(() => {
        clock.textContent = countdown(g.endsAt);
        if (new Date(g.endsAt).getTime() <= Date.now()) {
          clearInterval(timer);
          go(`/grupo/${id}`);
        }
      }, 1000);

      return () => {
        clearInterval(timer);
        stopListening();
        document.removeEventListener('keydown', onKey);
      };
    },
  );
}

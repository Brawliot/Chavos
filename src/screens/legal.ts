// Política de privacidad y aviso legal. Se pueden abrir sin estar registrado.
// Borrador redactado para una app pequeña entre amigos: revísalo antes de publicar.

import { LEGAL } from '../legal';
import { bindBack, esc, topbar, type ScreenCtx } from '../ui';

function backFrom(ctx: ScreenCtx): string {
  return ctx.params.get('desde') === 'ajustes' ? '/ajustes' : '/';
}

const L = {
  owner: esc(LEGAL.owner),
  email: esc(LEGAL.email),
  region: esc(LEGAL.dataRegion),
  hosting: esc(LEGAL.hosting),
};

export function renderPrivacy(root: HTMLElement, ctx: ScreenCtx): void {
  root.innerHTML = `
    ${topbar('Privacidad', backFrom(ctx))}
    <main class="form-page legal">
      <h2>Política de privacidad</h2>
      <p class="hint">Última actualización: ${esc(LEGAL.updated)}</p>

      <h3>Quién trata tus datos</h3>
      <p>${L.owner}, contacto: <a href="mailto:${L.email}">${L.email}</a>.</p>

      <h3>Qué datos guardamos</h3>
      <ul>
        <li><b>Tu nombre de usuario y el color de tu avatar.</b> Es lo único que pedimos para registrarte.</li>
        <li><b>Tu foto de perfil, si decides poner una.</b> La ven los miembros de tus grupos y la puedes quitar cuando quieras.</li>
        <li><b>Tus grupos, partidas, puntuaciones y gemas.</b></li>
        <li><b>Los mensajes que escribes en el chat de tus grupos.</b></li>
        <li><b>Si activas los avisos:</b> la dirección técnica que da tu navegador para poder enviarte avisos, y tus preferencias de avisos.</li>
        <li><b>Datos técnicos</b> necesarios para que funcione: un identificador de sesión anónimo y registros de seguridad (por ejemplo, cuántas veces has intentado algo en poco tiempo).</li>
      </ul>
      <p>No pedimos tu nombre real, tu teléfono, tu correo ni tu ubicación, y no usamos publicidad.</p>

      <h3>Para qué y con qué base legal</h3>
      <ul>
        <li>Para que puedas jugar con tus grupos, ver los rankings y usar el chat. Base legal: la prestación del servicio que pides al registrarte (art. 6.1.b RGPD).</li>
        <li>Para enviarte avisos, solo si los activas. Base legal: tu consentimiento (art. 6.1.a RGPD), que puedes retirar en Ajustes.</li>
        <li>Para evitar abusos y trampas. Base legal: el interés legítimo en mantener el servicio seguro (art. 6.1.f RGPD).</li>
        <li>Para saber cuánto se usa la app (cifras totales, sin identificar a nadie).</li>
      </ul>

      <h3>Quién más ve tus datos</h3>
      <p>Tu nombre, tus puntuaciones y tus mensajes solo los ven los miembros de tus grupos.</p>
      <p>Los datos se guardan en Supabase (${L.region}), que actúa como encargado del tratamiento. La web se sirve desde ${L.hosting}. Los avisos pasan por el servicio de notificaciones de tu navegador o móvil (Google, Apple o Mozilla), que solo recibe el texto del aviso.</p>
      <p>No vendemos ni cedemos tus datos a nadie.</p>

      <h3>Cuánto tiempo los guardamos</h3>
      <ul>
        <li>Mientras tengas cuenta. Si la borras, se borra todo al momento: perfil, partidas, mensajes y avisos.</li>
        <li>Las cuentas que empiezan el registro y no lo terminan se borran al día siguiente.</li>
        <li>Los avisos enviados se borran a los 7 días y los registros de seguridad a los 2 días.</li>
        <li>Si sales de un grupo, tus partidas de días pasados siguen contando en el historial de ese grupo.</li>
      </ul>

      <h3>Edad mínima</h3>
      <p>Tienes que tener al menos ${LEGAL.minAge} años para usar la app. Si tienes menos, necesitas que tu madre, padre o tutor dé su consentimiento y nos escriba a <a href="mailto:${L.email}">${L.email}</a>.</p>

      <h3>Tus derechos</h3>
      <p>Puedes acceder a tus datos, corregirlos, borrarlos, llevártelos, oponerte o limitar su uso. Puedes borrar tu cuenta tú mismo en Ajustes. Para todo lo demás, escribe a <a href="mailto:${L.email}">${L.email}</a>.</p>
      <p>Si crees que no tratamos bien tus datos, puedes reclamar ante la Agencia Española de Protección de Datos (aepd.es).</p>

      <h3>Almacenamiento en tu móvil</h3>
      <p>La app guarda en tu navegador tu sesión y alguna preferencia (por ejemplo, si ya has visto el resumen de ayer) para funcionar. No usamos cookies de publicidad ni de análisis de terceros.</p>

      <h3>Cambios</h3>
      <p>Si cambiamos esta política, lo diremos en la app.</p>
    </main>`;
  bindBack(root);
}

export function renderLegalNotice(root: HTMLElement, ctx: ScreenCtx): void {
  root.innerHTML = `
    ${topbar('Aviso legal', backFrom(ctx))}
    <main class="form-page legal">
      <h2>Aviso legal</h2>
      <p class="hint">Última actualización: ${esc(LEGAL.updated)}</p>

      <h3>Titular</h3>
      <p>${L.owner}${LEGAL.taxId ? `, NIF ${esc(LEGAL.taxId)}` : ''}. Contacto: <a href="mailto:${L.email}">${L.email}</a>.</p>

      <h3>Qué es chavales</h3>
      <p>Una app gratuita para jugar un minijuego al día con grupos de amigos. Se ofrece tal cual, sin garantía de que esté siempre disponible ni libre de errores.</p>

      <h3>Normas de uso</h3>
      <ul>
        <li>Tienes que tener al menos ${LEGAL.minAge} años, o el permiso de tu madre, padre o tutor.</li>
        <li>No uses nombres ni mensajes ofensivos, ni suplantes a nadie.</li>
        <li>No intentes hacer trampas, saturar el servicio ni acceder a datos de otros.</li>
        <li>Quien administra un grupo puede echar a quien no respete estas normas.</li>
        <li>Podemos borrar cuentas o mensajes que las incumplan.</li>
      </ul>

      <h3>Propiedad</h3>
      <p>El diseño, el código y los juegos de chavales pertenecen a su titular. Lo que escribes en el chat es tuyo y eres responsable de ello.</p>

      <h3>Ley aplicable</h3>
      <p>Se aplica la ley española.</p>
    </main>`;
  bindBack(root);
}

// La pantalla donde una persona le da permiso a Claude para leer los datos de
// Sure Rain por el conector daniel-mcp.
//
// 🔴 POR QUE VIVE ACA Y NO EN LA FUNCION. Supabase no deja servir HTML desde
//   una edge function en el dominio <ref>.supabase.co: un GET que devuelve
//   text/html se reescribe a text/plain, con CSP "default-src 'none'; sandbox"
//   (docs: Edge Functions -> Limits). Medido el 2026-09-19 en el primer
//   intento real de conexion: el navegador mostraba el codigo de la pagina.
//   La salida "oficial" es un dominio propio para el proyecto (un agregado
//   pago); esta es la gratis. La funcion redirige aca con el mismo
//   authorization_id, asi que en el panel de Supabase no cambia nada.
//
// El flujo, por HTTP pelado contra Auth de Supabase (las rutas son las mismas
// que usa auth-js; no se carga ninguna libreria de afuera):
//   1. Supabase -> funcion /consentimiento -> aca, con ?authorization_id=<id>
//   2. email y contraseña                          POST /auth/v1/token
//   3. ¿esta habilitada esta cuenta? (cortesia)    POST <funcion>/consentimiento/habilitado
//   4. detalles del pedido                         GET  /auth/v1/oauth/authorizations/<id>
//   5. Autorizar / Rechazar                        POST .../consent
//   6. Supabase devuelve redirect_url y se vuelve a Claude
//
// Nada secreto en este archivo: la clave es la PUBLICABLE del proyecto, hecha
// para viajar en un navegador. La sesion vive en una variable y se muere al
// cerrar la pestaña.
(() => {
  "use strict";

  const SB = "https://aajkssljvdcivbldrbhe.supabase.co";
  const CLAVE_PUBLICA = "sb_publishable_GqRAY8Zlv6-6DUNnk_Vt_w_Us8sivsN";
  const HABILITADO = SB + "/functions/v1/daniel-mcp/consentimiento/habilitado";
  // A donde se puede volver despues de autorizar. El redirect_url lo arma
  // Supabase con la URI registrada del cliente; igual se controla, para que
  // un pedido raro no pueda mandar a la persona a cualquier lado.
  const VUELTA_PERMITIDA = "https://claude.ai";

  const $ = (x) => document.getElementById(x);

  // Anti-marco: GitHub Pages no deja poner frame-ancestors. Si la pagina esta
  // adentro de un marco de otro sitio, no se muestra nada.
  if (window.top !== window.self) return;
  $("todo").classList.add("visible");

  const avisar = (t) => { $("aviso").textContent = t; $("aviso").classList.remove("oculto"); };
  const limpiar = () => $("aviso").classList.add("oculto");

  const id = new URLSearchParams(location.search).get("authorization_id") || "";
  if (!/^[A-Za-z0-9._~-]{1,100}$/.test(id)) {
    $("login").classList.add("oculto");
    avisar("Este enlace no trae el pedido de autorizacion. Volve a Claude y toca " +
           "Conectar de nuevo.");
    return;
  }

  let token = null;   // en memoria y en ningun lado mas

  async function api(metodo, ruta, cuerpo) {
    const h = { "apikey": CLAVE_PUBLICA, "Content-Type": "application/json" };
    if (token) h["Authorization"] = "Bearer " + token;
    const r = await fetch(SB + ruta, {
      method: metodo, headers: h, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.msg || j.error || ("HTTP " + r.status));
    return j;
  }

  function volver(url) {
    let u;
    try { u = new URL(url); } catch { u = null; }
    if (!u || u.origin !== VUELTA_PERMITIDA) {
      avisar("El servidor devolvio una direccion de vuelta inesperada. No se sigue.");
      return;
    }
    location.assign(u.href);
  }

  $("login").addEventListener("submit", async (ev) => {
    ev.preventDefault(); limpiar();
    const boton = ev.submitter || $("login").querySelector("button");
    boton.disabled = true;
    try {
      const s = await api("POST", "/auth/v1/token?grant_type=password",
                          { email: $("email").value.trim(), password: $("pass").value });
      token = s.access_token;
      $("pass").value = "";

      // No es el control de verdad —ese esta en el endpoint MCP—: evita que
      // alguien autorice, se vaya contento y recien despues descubra que no
      // tiene permiso.
      const q = await fetch(HABILITADO,
                            { method: "POST", headers: { "Authorization": "Bearer " + token } });
      const h = await q.json().catch(() => ({}));
      if (!h.habilitado) {
        token = null;
        avisar(h.mensaje || "Esa cuenta no esta habilitada.");
        return;
      }

      const d = await api("GET", "/auth/v1/oauth/authorizations/" + encodeURIComponent(id));
      // Si ya habia dado el permiso antes, Supabase contesta solo con el
      // redirect y no hay nada que preguntar.
      if (d && d.redirect_url && !d.client) { volver(d.redirect_url); return; }
      const c = d.client || d;
      $("quien").textContent = c.client_name || c.name || c.client_id || "Una aplicacion";
      const sc = (d.scope || "").trim();
      $("alcance").textContent = sc ? ("Permisos pedidos: " + sc) : "";
      $("login").classList.add("oculto");
      $("permiso").classList.remove("oculto");
    } catch (e) {
      avisar(String((e && e.message) || e));
    } finally {
      boton.disabled = false;
    }
  });

  async function decidir(accion) {
    limpiar();
    $("si").disabled = true; $("no").disabled = true;
    try {
      const r = await api("POST",
        "/auth/v1/oauth/authorizations/" + encodeURIComponent(id) + "/consent",
        { action: accion });
      if (r && r.redirect_url) volver(r.redirect_url);
      else avisar("Listo, pero el servidor no devolvio a donde volver. Cerra esta ventana.");
    } catch (e) {
      avisar(String((e && e.message) || e));
      $("si").disabled = false; $("no").disabled = false;
    }
  }
  $("si").addEventListener("click", () => decidir("approve"));
  $("no").addEventListener("click", () => decidir("deny"));
})();

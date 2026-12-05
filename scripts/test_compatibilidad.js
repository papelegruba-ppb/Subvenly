#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("index.html", "utf8");
if (/\b(?:localStorage|sessionStorage)\.(?:getItem|setItem)\s*\(/.test(html) || /\bLS\./.test(html)) {
  throw new Error("Las respuestas del test no deben leerse ni persistirse en el almacenamiento del navegador.");
}
if (!html.includes('localStorage.removeItem("ans_subvenly")') || !html.includes('sessionStorage.removeItem("ans_subvenly")')) {
  throw new Error("Deben eliminarse los datos heredados del test al abrir la versión nueva.");
}

function activeFunction(name) {
  const start = html.lastIndexOf("function " + name + "(");
  if (start < 0) throw new Error("No se encuentra la función activa " + name);
  const end = html.indexOf("\nfunction ", start + 1);
  return html.slice(start, end < 0 ? html.length : end);
}
function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error(label + ": esperado " + expected + ", recibido " + actual);
}
const values = {};
const context = {
  values,
  valorAid: key => values[key],
  nrm: value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(),
  n1lab: value => {
    const t = String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    return t.includes("union europea") || t === "ue" ? "Unión Europea" :
      t.startsWith("estatal") ? "Estatal" : t.includes("autonom") || t === "regional" ? "Autonómica" :
      t.includes("local") ? "Local" : "Otros";
  },
  CCAA: [["Andalucía","andalucia"],["Aragón","aragon"],["Asturias","asturias|principado de asturias"],["Illes Balears","illes balears|islas baleares"],["Canarias","canarias"],["Cantabria","cantabria"],["Castilla y León","castilla y leon"],["Castilla-La Mancha","castilla-la mancha|castilla la mancha"],["Cataluña","cataluna|catalunya"],["Comunitat Valenciana","comunitat valenciana|comunidad valenciana"],["Extremadura","extremadura"],["Galicia","galicia"],["Comunidad de Madrid","comunidad de madrid"],["Región de Murcia","region de murcia"],["Navarra","navarra|comunidad foral de navarra"],["País Vasco","pais vasco|euskadi"],["La Rioja","la rioja"],["Ceuta","ceuta|ciudad autonoma de ceuta"],["Melilla","melilla|ciudad autonoma de melilla"]],
  tiposBen: value => value && typeof value === "object" ? value : null
};
vm.createContext(context);
context.fmt = value => String(value || "");
vm.runInContext([activeFunction("estado"), activeFunction("estadoNov"), activeFunction("evalAid"), activeFunction("ccaaDe"), activeFunction("encajeNov")].join("\n"), context);

assertEqual(context.ccaaDe("COMUNIDAD FORAL DE NAVARRA"), "Navarra", "La comunidad foral de Navarra debe reconocerse por su nombre oficial");
assertEqual(context.ccaaDe("Provincia de Madrid"), "", "No debe inferirse la comunidad autónoma por una coincidencia parcial");
assertEqual(context.estadoNov({estadoConvocatoria:"Cerrada"}), "cerrada", "Una novedad marcada como cerrada debe ocultarse");
assertEqual(context.estadoNov({estadoManual:"Fuera de plazo"}), "cerrada", "Una novedad fuera de plazo debe ocultarse");
assertEqual(context.estadoNov({cierreFechaHora:"2000-01-01T00:00:00Z"}), "cerrada", "Una novedad con hora de cierre pasada debe ocultarse");
function testAid(label, answerValues, aid, expected) {
  Object.keys(values).forEach(k => delete values[k]);
  Object.assign(values, answerValues);
  aid = Object.assign({beneficiarios:["particulares"]}, aid);
  assertEqual(context.evalAid(aid).s, expected, label);
}
testAid("1. Requisitos exactos", {alta:"si",ccaa:"Cataluña"}, {reqs:{alta:"si",ccaa:"Cataluña"}}, "si");
testAid("2. Requisito incumplido", {alta:"no"}, {reqs:{alta:"si"}}, "no");
testAid("3. Respuesta ausente", {}, {reqs:{alta:"si"}}, "mid");
testAid("4. Respuesta No sé", {alta:"nose"}, {reqs:{alta:"si"}}, "mid");
testAid("5. Opción permitida", {familiaEvento:"primer_hijo"}, {reqs:{familiaEvento:{oneOf:["primer_hijo","otro_hijo"]}}}, "si");
testAid("6. Opción excluida", {familiaEvento:"crianza"}, {reqs:{familiaEvento:{oneOf:["primer_hijo","otro_hijo"]}}}, "no");
testAid("7. Valor numérico dentro del mínimo", {cotizados:"420"}, {reqs:{cotizados:{min:360}}}, "si");
testAid("8. Valor numérico inferior al mínimo", {cotizados:"300"}, {reqs:{cotizados:{min:360}}}, "no");
testAid("9. Ficha sin requisitos evaluables", {}, {reqs:{}}, "mid");
testAid("10. Ficha pendiente de verificación", {alta:"si"}, {reqs:{alta:"si"},pend:true}, "mid");
testAid("11. Beneficiarios sin verificar", {alta:"si"}, {beneficiarios:["por_verificar"],reqs:{alta:"si"}}, "mid");
testAid("12. Convocatoria cerrada nunca puede encajar", {alta:"si"}, {cerrada:true,reqs:{alta:"si"}}, "no");

function profile(overrides={}) {
  return Object.assign({perfil:"particular",particular:true,aut:false,soc:false,ccaa:"Cataluña",muni:"Barcelona",ccaaResidencia:"Cataluña",muniResidencia:"Barcelona"}, overrides);
}
function novelty(label, item, pf, expected) {
  const result = context.encajeNov(item, pf);
  assertEqual(result.s, expected, label + " " + JSON.stringify({result,pf,item}));
}
const persona = {persona:true,aut:false,soc:false};
const empresa = {persona:false,aut:true,soc:true};
novelty("11. Ayuda autonómica en la comunidad correcta",
  {n1:"Autonómica",n2:"Cataluña",beneficiarios:persona}, profile(), "si");
novelty("12. Ayuda autonómica fuera de la comunidad",
  {n1:"Autonómica",n2:"Galicia",beneficiarios:persona}, profile(), "no");
novelty("13. Territorio autonómico sin datos suficientes",
  {n1:"Autonómica",n2:"",beneficiarios:persona}, profile({ccaa:""}), "mid");
novelty("14. Ayuda local en el municipio correcto",
  {n1:"Local",n2:"Cataluña",n3:"Ajuntament de Barcelona",titulo:"Ayuda municipal",organo:"Ajuntament de Barcelona",beneficiarios:persona},
  profile(), "si");
novelty("15. Ayuda local en municipio distinto",
  {n1:"Local",n2:"Cataluña",n3:"Ajuntament de Girona",titulo:"Ayuda municipal",organo:"Ajuntament de Girona",beneficiarios:persona},
  profile(), "no");
novelty("16. Beneficiarios no identificados",
  {n1:"Autonómica",n2:"Cataluña",beneficiarios:""}, profile(), "mid");
novelty("17. Ayuda estatal: no excluir por comunidad autónoma",
  {n1:"Estatal",n2:"España",beneficiarios:empresa}, profile({perfil:"autonomo",particular:false,aut:true,soc:false}), "si");
novelty("18. Beneficiarios incompatibles con datos incompletos",
  {n1:"Estatal",n2:"España",beneficiarios:empresa}, profile(), "mid");
novelty("19. Ayuda europea con beneficiarios compatibles",
  {n1:"Unión Europea",n2:"Unión Europea",beneficiarios:persona}, profile(), "si");
novelty("20. Ayuda europea sin beneficiarios identificados",
  {n1:"Unión Europea",n2:"Unión Europea",beneficiarios:""}, profile(), "mid");

const chatSourceStart = html.indexOf("var CHAT_CONCEPTOS=");
const chatSourceEnd = html.indexOf("\nfunction initChatFilter()", chatSourceStart);
if (chatSourceStart < 0 || chatSourceEnd < 0) throw new Error("No se encuentra el motor local del orientador");
vm.runInContext(html.slice(chatSourceStart, chatSourceEnd), context);
context.chatTokens = [];
assertEqual(context.normalizarConsultaChat("AUTÓNOMA, energía y alquiler"), "autonoma energia y alquiler", "El orientador debe normalizar tildes y mayúsculas");
assertEqual(context.tokenizarConsultaChat("Soy autónomo y busco subvenciones para contratar una persona").join(","), "autonom,contrat", "El orientador debe reconocer autónomos y contratación");
assertEqual(context.tokenizarConsultaChat("Quiero ayuda para mi vivienda").join(","), "vivienda", "El orientador debe reconocer vivienda aunque se describa como ayuda para casa");
assertEqual(context.tokenizarConsultaChat("paro y subsidio").join(","), "desempleo", "El orientador debe unificar paro y subsidio");
assertEqual(context.tokenizarConsultaChat("a de y o").length, 0, "El orientador debe pedir más detalle ante una consulta sin términos útiles");
assertEqual(context.tokenizarConsultaChat("uno dos tres cuatro cinco seis siete ocho nueve diez once doce").length, 8, "El orientador debe limitar el número de términos");
context.chatTokens = ["desempleo"];
if (!context.coincideConsultaChat("prestacion contributiva por desempleo")) throw new Error("Debe reconocer prestaciones contributivas por desempleo");
if (!context.coincideConsultaChat("me he quedado sin trabajo")) throw new Error("Debe reconocer expresiones cotidianas de desempleo");
if (!context.coincideConsultaChat("me han despedido")) throw new Error("Debe reconocer expresiones cotidianas de despido");
context.chatTokens = ["vivienda"];
if (!context.coincideConsultaChat("ayuda para el alquiler de vivienda habitual")) throw new Error("Debe reconocer alquiler y vivienda como el mismo ámbito");
context.chatTokens = ["autonom","contrat"];
if (!context.coincideConsultaChat("subvencion para autonomos que contratan trabajadores")) throw new Error("Debe combinar conceptos para filtrar el catálogo");
if (context.coincideConsultaChat("ayuda para estudios universitarios")) throw new Error("No debe mostrar resultados sin coincidencia temática");
if (!html.includes('Buscaré coincidencias únicamente en las ayudas y subvenciones disponibles en Subvenly') ||
    !html.includes("coincideConsultaChat(texto)") || !html.includes("a.beneficiarios")) {
  throw new Error("El orientador debe filtrar el catálogo local de Subvenly");
}
const chatFn = activeFunction("initChatFilter");
if (/fetch\s*\(|XMLHttpRequest|https?:\/\//i.test(chatFn)) {
  throw new Error("El orientador no debe realizar búsquedas externas");
}
// Accesibilidad estructural y controles esenciales (WCAG 2.2 AA).
function requireHtml(condition, message) {
  if (!condition) throw new Error("Accesibilidad: " + message);
}
requireHtml(/<html lang="es">/.test(html), "Debe declararse el idioma principal.");
requireHtml(/<a class="skip-link" href="#main-content">/.test(html), "Debe existir un enlace para saltar al contenido.");
requireHtml(/<main id="main-content">/.test(html), "Debe existir un landmark main.");
requireHtml(/role="dialog" aria-labelledby="subvenly-chat-title"/.test(html), "El panel de chat debe tener nombre accesible y semántica de diálogo.");
requireHtml(/id="chat-launcher"[^>]*aria-expanded="false"[^>]*aria-controls="subvenly-chat-panel"/.test(html), "El lanzador debe exponer su estado y controlar el panel.");
requireHtml(/<label class="sr-only" for="chat-filter-input">/.test(html), "El campo del chat debe tener una etiqueta asociada.");
requireHtml(/id="chat-filter-feedback"[^>]*role="status"[^>]*aria-live="polite"/.test(html), "Los resultados del chat deben anunciarse sin interrumpir.");
requireHtml(/:focus-visible[^}]*outline:3px/.test(html), "Los controles deben conservar un indicador de foco visible.");
requireHtml(/prefers-reduced-motion:reduce/.test(html), "Debe respetarse la preferencia de movimiento reducido.");
requireHtml(/--mut:#65676D/.test(html), "El texto secundario del tema claro debe usar el color con contraste revisado.");
requireHtml(/role="tablist"[^>]*aria-orientation="horizontal"/.test(html), "La navegación principal debe exponer un tablist horizontal.");
requireHtml((html.match(/<button[^>]*role="tab"/g)||[]).length===2, "Cada pestaña debe tener el rol tab.");
requireHtml((html.match(/role="tabpanel"/g)||[]).length===2, "Cada pestaña debe controlar un panel identificado.");
requireHtml(/e.key==="ArrowRight"[^}]*ArrowLeft/.test(html), "Las pestañas deben poder recorrerse con las flechas del teclado.");
requireHtml(/tabAyudas\.tabIndex=ayudas\?0:-1/.test(html), "Solo la pestaña activa debe permanecer en el orden de tabulación.");
requireHtml(/function cerrarChat\(\)[\s\S]*launcher\.focus\(\)/.test(html), "Al cerrar el chat, el foco debe volver al lanzador.");
requireHtml(/function abrirTest\(\)[\s\S]*summary\.focus\(\{preventScroll:true\}\)/.test(html), "Al abrir el test, el foco debe pasar a su encabezado.");
requireHtml(/id="list" aria-live="polite" tabindex="-1"/.test(html), "La zona de resultados debe poder recibir el foco.");
requireHtml(/function abrirTest\(\)[\s\S]*prefers-reduced-motion: reduce[\s\S]*reduce\?"auto":"smooth"/.test(html), "El desplazamiento programático debe respetar movimiento reducido.");
requireHtml(/Actividad económica o empresa",onClick:function\(\)\{A=\{\};save\(\);renderProfile\(\);refrescar\(\);cerrarChat\(\);abrirTest\(\)\}/.test(html), "La opción de actividad económica debe dejar que la persona elija entre autónomo y sociedad, sin preseleccionar sociedad.");
requireHtml(/tamanoEmpresa:\[\["micro","Microempresa"\],\["pequena","Pequeña empresa"\],\["mediana","Mediana empresa"\],\["grande","Gran empresa"\]\]/.test(html), "Debe existir una clasificación de tamaño empresarial para las fichas que la necesiten.");
requireHtml(/w\.setAttribute\("role","group"\);w\.setAttribute\("aria-label",QUESTIONS\[key\]\|\|key\)/.test(html), "Los grupos de botones Sí/No deben tener un nombre accesible.");
requireHtml(/pane\.setAttribute\("role","tabpanel"\)[\s\S]*aria-labelledby/.test(html), "El panel de la ficha debe estar relacionado con su pestaña activa.");
requireHtml(/b\.setAttribute\("aria-controls","pane"\)[\s\S]*b\.tabIndex=tab===o\[0\]\?0:-1/.test(html), "Las pestañas de ficha deben controlar el panel y gestionar el foco.");
requireHtml(/tabs\.querySelectorAll\('\[role="tab"\]'\)[\s\S]*ArrowRight[\s\S]*ArrowLeft/.test(html), "Las pestañas de ficha deben admitir navegación por teclado.");
requireHtml(/lastDialogTrigger=document\.activeElement[\s\S]*lastDialogTrigger\.focus\(\)/.test(html), "El diálogo debe devolver el foco al control que lo abrió.");
requireHtml(/function okUrl\(u\)\{try\{var x=new URL\(String\(u\|\|""\)\)/.test(html), "Los enlaces externos deben validarse mediante URL y protocolo.");
requireHtml(!html.includes('alertLink(a,"alt")'), "No debe quedar una llamada a una función inexistente al abrir fichas cerradas.");
requireHtml(/Se abrirá tu aplicación de correo[\s\S]*tendrás que revisarlo y enviarlo tú/.test(html), "El formulario debe explicar que el correo lo envía la persona, no la web.");
requireHtml(/\.lead,[^}]*text-align:left/.test(html) && !/text-align:\\s*justify/.test(html), "Los párrafos largos deben alinearse a la izquierda para facilitar la lectura.");
function colorVar(name) {
  const match = html.match(new RegExp("--" + name + ":(#[0-9A-Fa-f]{6})"));
  if (!match) throw new Error("Falta la variable de color " + name);
  return match[1];
}
function luminance(hex) {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
const bg = colorVar("bg"), ink = colorVar("ink"), muted = colorVar("mut");
const accent = colorVar("accent"), accentInk = colorVar("accent-ink"), focus = colorVar("focus");
requireHtml(contrast(ink, bg) >= 4.5 && contrast(muted, bg) >= 4.5, "El texto normal debe alcanzar contraste AA 4.5:1.");
requireHtml(contrast(accentInk, accent) >= 4.5, "El texto de los botones lilas debe alcanzar contraste AA 4.5:1.");
requireHtml(contrast(colorVar("ok"), colorVar("okbg")) >= 4.5 &&
  contrast(colorVar("mid"), colorVar("midbg")) >= 4.5 &&
  contrast(colorVar("no"), colorVar("nobg")) >= 4.5, "Los estados deben alcanzar contraste AA 4.5:1.");
requireHtml(contrast(focus, bg) >= 3 && contrast(focus, accent) >= 3, "El indicador de foco debe alcanzar contraste no textual 3:1.");
requireHtml(/subvenly-chat-head small\{[^}]*opacity:1/.test(html), "El subtítulo del chat no debe reducir el contraste mediante opacidad.");
console.log("OK: accesibilidad estructural, teclado, gestión del foco, movimiento reducido, perfil, fichas y enlaces.");

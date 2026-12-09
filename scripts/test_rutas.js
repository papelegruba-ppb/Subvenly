#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("index.html", "utf8");

function activeFunction(name) {
  const start = html.lastIndexOf("function " + name + "(");
  if (start < 0) throw new Error("No se encuentra la función activa " + name);
  const end = html.indexOf("\nfunction ", start + 1);
  return html.slice(start, end < 0 ? html.length : end);
}

const context = {
  A: {},
  AIDS: [],
  DEP: {indefinido:"contratar", joven:"contratar", bcn:"contratar", sl24:"sl"},
  CATONLY: ["amb", "lleida", "centre", "ponent"],
  IMPLICITO: {sl:{nuevo:"no",tarifa:"no",jovenyo:"no",paro:"no",desempleado:"no"},aut:{sl:"no",sl24:"no"}},
  fmt: value => value,
  Date,
  Math,
  Array,
  nrm: value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(),
  eff: key => context.A[key],
  n1lab: value => String(value || "").toLowerCase().includes("local") ? "Local" : "Autonómica",
  ccaaDe: value => value
};
vm.createContext(context);
vm.runInContext(["camino","anadirRutaPersonal","requisitoEnCatalogo","preguntasActivas","secuencia","mostrar","aplicaPerfil","estado","valorAid","evalAid","perfilNov","tiposBen","encajeNov","fuenteNov","estadoNov"].map(activeFunction).join("\n"), context);
context.AIDS = [{beneficiarios:["autonomos"],reqs:{nuevo:"si",paro:"si",desempleado:"si",tarifa:"si",hacienda:"si"}},{beneficiarios:["pymes"],reqs:{sl:"si"}},{beneficiarios:["autonomos","pymes","grandes_empresas"],reqs:{contratar:"si",indefinido:"si"}}];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(context.fuenteNov({id:"934562",link:"https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/934562"}) === "Fuente: BDNS",
  "Las novedades BDNS deben mostrar su fuente aunque el registro antiguo no tenga el campo fuente.");
assert(context.fuenteNov({id:"cido-21573898",link:"https://cido.diba.cat/subvencions/21573898/ajuts"}) === "Fuente: CIDO · Diputació de Barcelona",
  "Las novedades CIDO deben conservar la atribución de origen.");
assert(context.fuenteNov({id:"UE-HORIZON-TEST",link:"https://ec.europa.eu/info/funding-tenders/topic-details/test"}) === "Fuente: Comisión Europea",
  "Las novedades de la UE deben identificar la fuente europea.");
assert(context.fuenteNov({id:"otro",organo:"Organismo local"}) === "Organismo: Organismo local · fuente por identificar",
  "No se debe inventar la fuente cuando no puede identificarse con seguridad.");
assert(context.estadoNov({}) === "por verificar" && context.estadoNov({estadoConvocatoria:"en plazo"}) === "en plazo" &&
  context.estadoNov({estadoConvocatoria:"cerrada"}) === "cerrada",
  "Las novedades sin estado confirmado deben quedar marcadas por verificar y conservar los estados conocidos.");
function setAnswers(values) { context.A = values; }
function sequence() { return Array.from(context.secuencia()); }

setAnswers({perfil:"particular",situacionPersonal:"desempleo",familia:"si",social:"si",ccaa:"Cataluña",provincia:"Barcelona",paroPrevio:"si",demandaEmpleo:"no"});
let q = sequence();
assert(q.includes("situacionPersonal") && q.includes("empleoSituacion") && q.includes("cotizados") && q.includes("tramitar"),
  "La ruta de desempleo no incluye las preguntas específicas.");
assert(context.mostrar("fechaAgotamiento"), "Debe pedir fecha de agotamiento cuando se confirma paro previo.");
context.A.paroPrevio = "no";
assert(!context.mostrar("fechaAgotamiento"), "No debe pedir fecha de agotamiento si no se agotó el paro.");
context.A.paroPrevio = "si";
assert(!context.mostrar("fechaRetorno"), "No debe mostrar la fecha de retorno en la ruta de desempleo.");

setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si"});
q = sequence();
assert(q.includes("familiaEvento") && !q.includes("empleoSituacion"),
  "La ruta familiar debe evitar preguntas de desempleo.");
assert(!context.mostrar("empleoSituacion"), "No debe mostrar preguntas de empleo en la ruta familiar.");

setAnswers({perfil:"ambos",situacionPersonal:"desempleo",familia:"si",direccionIgual:"no"});
q = sequence();
assert(q.includes("alta") && q.includes("ccaa") && q.includes("situacionPersonal") && q.includes("empleoSituacion"),
  "El perfil mixto debe conservar la ruta de negocio y mostrar la ruta personal aunque falte forma jurídica.");

setAnswers({perfil:"ambos",direccionIgual:"no",ccaa:"Comunidad de Madrid",provincia:"Madrid",municipio:"Madrid",ccaaResidencia:"Cataluña",provinciaResidencia:"Barcelona",municipioResidencia:"Barcelona"});
q = sequence();
assert(q.includes("ccaa") && q.includes("ccaaResidencia") && q.includes("municipioResidencia"),
  "El perfil mixto debe recoger por separado la ubicación de actividad y la residencia.");
const personalAid = context.evalAid({perfil:"personal",beneficiarios:["particulares"],reqs:{ccaa:"Cataluña"}});
const businessAid = context.evalAid({perfil:"negocio",beneficiarios:["pymes"],reqs:{ccaa:"Comunidad de Madrid"}});
assert(personalAid.s === "si" && businessAid.s === "si",
  "Las ayudas personales deben evaluarse con la residencia y las empresariales con el centro de actividad.");

setAnswers({perfil:"ambos",alta:"si",ccaa:"Comunidad de Madrid",provincia:"Madrid",municipio:"Madrid",ccaaResidencia:"Cataluña",provinciaResidencia:"Barcelona",municipioResidencia:"Barcelona"});
const pf = context.perfilNov();
const personalNovelty = context.encajeNov({n1:"regional",n2:"Cataluña",beneficiarios:"personas físicas y familias"},pf);
const businessNovelty = context.encajeNov({n1:"regional",n2:"Comunidad de Madrid",beneficiarios:"autónomos y pymes"},pf);
assert(personalNovelty.s === "si" && businessNovelty.s === "si",
  "Las novedades personales y empresariales deben comparar su territorio correspondiente: " + JSON.stringify({pf,personalNovelty,businessNovelty}));
const localUnknownBeneficiary = context.encajeNov({
  n1:"local", n2:"Cataluña", n3:"Ajuntament de Barcelona",
  organo:"Ajuntament de Barcelona", titulo:"Ayuda local", beneficiarios:""
},pf);
assert(localUnknownBeneficiary.s === "mid",
  "Una novedad local sin beneficiarios identificados no debe descartarse si coincide con la residencia aunque la actividad esté en otra comunidad: " + JSON.stringify(localUnknownBeneficiary));

setAnswers({perfil:"particular",situacionPersonal:"familia",ccaa:"",municipio:"",ccaaResidencia:"Cataluña",provinciaResidencia:"Barcelona",municipioResidencia:"Barcelona"});
const pfParticular = context.perfilNov();
const personalOnlyRegional = context.encajeNov({
  n1:"regional", n2:"Cataluña", n3:"Generalitat de Catalunya",
  organo:"Generalitat de Catalunya", titulo:"Ayuda para familias",
  beneficiarios:"personas físicas y familias"
}, pfParticular);
const personalOnlyLocal = context.encajeNov({
  n1:"local", n2:"Cataluña", n3:"Ajuntament de Barcelona",
  organo:"Ajuntament de Barcelona", titulo:"Ayuda municipal para familias",
  beneficiarios:"personas físicas y familias"
}, pfParticular);
assert(personalOnlyRegional.s === "si" && personalOnlyLocal.s === "si",
  "El perfil particular debe evaluar las novedades autonómicas y locales con su residencia, aunque no tenga ubicación de actividad: " +
  JSON.stringify({pfParticular,personalOnlyRegional,personalOnlyLocal}));

setAnswers({perfil:"particular",situacionPersonal:"retorno",retorno:"si",cirbeNecesidad:"si"});
q = sequence();
assert(q.includes("trabajoExtranjero") && q.includes("cirbeNecesidad"),
  "La ruta de retorno debe ofrecer preguntas de trabajo exterior y necesidad de CIRBE.");
assert(context.mostrar("fechaRetorno"), "Debe mostrar la fecha de retorno si ya regresó.");

setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"crianza"});
q = sequence();
assert(q.includes("familiaEvento") && q.includes("menores") && !q.includes("nacimientoFecha") && !q.includes("alquiler"),
  "La ruta de crianza debe preguntar por menores, sin pedir una fecha de nacimiento ni alquiler.");
setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"primer_hijo"});
q = sequence();
assert(q.includes("nacimientoFecha") && !q.includes("menores"),
  "La ruta de primer hijo debe pedir la fecha, no un recuento de menores a cargo.");
setAnswers({perfil:"particular",situacionPersonal:"vivienda",alquiler:"si",nacionalidad:"espanola"});
q = sequence();
assert(q.indexOf("alquiler") < q.indexOf("contratoAlquiler") && q.indexOf("contratoAlquiler") < q.indexOf("empadronamiento"),
  "Las preguntas de alquiler deben aparecer antes de contrato y empadronamiento.");
assert(!context.mostrar("residenciaLegal"), "No debe pedir autorización de residencia a una persona con nacionalidad española.");
setAnswers({perfil:"particular",situacionPersonal:"retorno",retorno:"no",nacionalidad:"espanola"});
q = sequence();
assert(!q.includes("paisProcedencia") && !q.includes("cotizadosAntesEmigrar") && !q.includes("empleoSituacion"),
  "Si todavía no ha regresado, no debe mostrar el bloque de prestaciones posteriores al retorno.");
setAnswers({perfil:"particular",situacionPersonal:"retorno",retorno:"si",trabajoExtranjero:"si",nacionalidad:"espanola"});
q = sequence();
assert(q.includes("paisProcedencia") && q.includes("mesesTrabajoExtranjero") && q.includes("cotizadosAntesEmigrar"),
  "Tras confirmar el retorno y el trabajo en el extranjero, deben aparecer las preguntas necesarias para SEPE.");
setAnswers({perfil:"particular",situacionPersonal:"desempleo",edad:"53"});
q = sequence();
assert(q.includes("cotizacionDesempleo6"), "La pregunta de seis años cotizados solo debe aparecer al llegar a los 52 años.");
setAnswers({perfil:"particular",situacionPersonal:"desempleo",social:"si",familia:"si",alquiler:"si"});
const familyAidWrongRoute = context.evalAid({perfil:"personal",reqs:{familia:"si"}});
const housingAidWrongRoute = context.evalAid({perfil:"personal",reqs:{alquiler:"si"}});
assert(familyAidWrongRoute.s === "no" && housingAidWrongRoute.s === "no",
  "Las ayudas de familia y alquiler deben descartarse cuando la persona ha elegido otra ruta.");
setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"crianza"});
const birthAidWrongEvent = context.evalAid({perfil:"personal",reqs:{familia:"si",familiaEvento:{oneOf:["primer_hijo","otro_hijo"]}}});
assert(birthAidWrongEvent.s === "no", "Una ayuda por nacimiento no debe encajar automáticamente si solo busca ayudas de crianza.");

setAnswers({perfil:"particular",situacionPersonal:"desempleo",cotizados:"300",empleoSituacion:"asalariado",motivoFin:"despido"});
const insufficientDays = context.evalAid({perfil:"personal",reqs:{situacionPersonal:"desempleo",cotizados:{min:360}}});
assert(insufficientDays.s === "no", "La evaluación numérica debe descartar cotizaciones inferiores al mínimo requerido.");
setAnswers({perfil:"particular",situacionPersonal:"desempleo",cotizados:"420",empleoSituacion:"asalariado",motivoFin:"baja_voluntaria"});
const voluntaryQuit = context.evalAid({perfil:"personal",reqs:{motivoFin:{oneOf:["despido","fin_contrato","ere","otro"]}}});
assert(voluntaryQuit.s === "no", "La evaluación por opciones debe descartar la baja voluntaria cuando el requisito es desempleo legal.");

setAnswers({perfil:"autonomo",alta:"si"});
assert(context.aplicaPerfil({perfil:"negocio"}) && !context.aplicaPerfil({perfil:"personal"}),
  "El perfil autónomo debe priorizar ayudas de actividad; las ayudas personales se incluyen al elegir el perfil mixto.");
q = sequence();
assert(q.includes("contratar") && q.includes("indefinido") && q.includes("direccionIgual") && !q.includes("plantilla"),
  "La ruta de autónomo debe preguntar por contratación y dirección fiscal, pero no por plantilla si ninguna ficha la exige.");
assert(!q.includes("situacionPersonal") && !q.includes("social") && !q.includes("fiscal") && !q.includes("emergenciasActividad"),
  "La ruta de autónomo no debe repetir el cuestionario personal ni preguntas de ayudas que no existen en el catálogo activo.");
setAnswers({perfil:"autonomo",alta:"si",direccionIgual:"si",ccaa:"Cataluña",municipio:"Lleida"});
q = sequence();
assert(!q.includes("ccaaResidencia") && !q.includes("provinciaResidencia") && !q.includes("municipioResidencia"),
  "Si las direcciones coinciden, no debe pedir una segunda ubicación.");
assert(!context.mostrar("ccaaResidencia") && !context.mostrar("provinciaResidencia") && !context.mostrar("municipioResidencia"),
  "Los selectores de residencia deben permanecer ocultos cuando las direcciones coinciden.");
setAnswers({perfil:"autonomo",alta:"si",direccionIgual:"no"});
q = sequence();
assert(q.includes("ccaaResidencia") && q.includes("provinciaResidencia") && q.includes("municipioResidencia"),
  "Si las direcciones son distintas, debe pedir la ubicación de residencia.");
setAnswers({perfil:"ambos",alta:"si",direccionIgual:"si"});
q = sequence();
assert(q.includes("situacionPersonal") && q.includes("social") && !q.includes("ccaaResidencia"),
  "El perfil mixto mantiene la ruta personal, pero reutiliza la dirección del negocio si coincide.");

const status = context.estado({pend:true,cierre:"2020-01-01",plazo:"Fecha provisional"});
assert(status.k === "pending", "Una convocatoria pendiente no debe cerrarse por una fecha provisional ya pasada.");
const ongoing = context.estado({perm:true,estadoManual:"Requisitos sujetos a comprobación oficial"});
assert(ongoing.k === "perm", "Una prestación de solicitud continua no debe etiquetarse como pendiente de convocatoria.");


setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"primer_hijo",edad:"30",nacimientoAlta:"si",nacimientoSubsidio:"no",nacimientoCotizacionMinima:"si"});
assert(context.evalAid({perfil:"personal",beneficiarios:["particulares"],reqs:{nacimientoRequisitos:"si"}}).s==="si",
  "El nacimiento debe encajar cuando existe alta/asimilada y cotización mínima.");
setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"primer_hijo",edad:"30",nacimientoAlta:"si",nacimientoSubsidio:"si"});
assert(context.evalAid({perfil:"personal",beneficiarios:["particulares"],reqs:{nacimientoRequisitos:"si"}}).s==="no",
  "El subsidio asistencial por desempleo no debe marcar la prestación INSS como encaje.");
setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"primer_hijo",edad:"30",nacimientoAlta:"si",nacimientoSubsidio:"no",nacimientoCotizacionMinima:"no"});
assert(context.evalAid({perfil:"personal",beneficiarios:["particulares"],reqs:{nacimientoRequisitos:"si"}}).s==="mid",
  "Si falta cotización, debe quedar por confirmar el subsidio especial no contributivo.");
setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"primer_hijo",edad:"20",nacimientoAlta:"si",nacimientoSubsidio:"no"});
assert(context.evalAid({perfil:"personal",beneficiarios:["particulares"],reqs:{nacimientoRequisitos:"si"}}).s==="si",
  "A menores de 21 años no se les debe exigir cotización mínima.");
setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"primer_hijo",ccaa:"Comunidad de Madrid",municipio:"Madrid",municipioMadrid5:"si",nacionalidad:"espanola"});
assert(context.valorAid("municipioMadrid",{perfil:"personal"})==="si" &&
  context.valorAid("residenciaLegal",{perfil:"personal"})==="no_aplica",
  "Las ayudas municipales de Madrid deben usar la residencia y aceptar nacionalidad española sin pedir residencia legal.");
// La rama de empresa solo pregunta los datos que alguna ficha activa necesita.
context.AIDS = [{beneficiarios:["pymes"],reqs:{sl:"si",tamanoEmpresa:{oneOf:["micro","pequena"]},contratar:"si",indefinido:"si"}}];
setAnswers({perfil:"empresa",forma:"sl",sl:"si",ccaa:"Cataluña"});
q = sequence();
assert(q.includes("tamanoEmpresa") && q.includes("contratar") && q.includes("indefinido"),
  "Debe preguntar tamaño y contratación cuando existen fichas activas que lo exigen.");
assert(!q.includes("sl24") && !q.includes("plantilla") && !q.includes("joven") && !q.includes("bcn"),
  "No debe preguntar antigüedad, plantilla, edad o municipio si ninguna ficha activa lo requiere.");
context.AIDS = [{reqs:{sl:"si"}}];
setAnswers({perfil:"empresa",forma:"sl",sl:"si",ccaa:"Cataluña"});
q = sequence();
assert(!q.includes("tamanoEmpresa") && !q.includes("contratar") && !q.includes("indefinido"),
  "No debe preguntar tamaño ni contratación cuando el catálogo no lo exige.");
setAnswers({perfil:"particular",situacionPersonal:"incapacidad",bajaSituacion:"menopausia"});
q=sequence();
assert(q.includes("bajaSituacion") && q.includes("bajaAlta") && q.includes("bajaFecha") && !q.includes("bajaCotizacion"),"La ruta de menopausia debe preguntar fecha de inicio, pero no cotización mínima.");
setAnswers({perfil:"particular",situacionPersonal:"incapacidad",bajaSituacion:"semana39"});
q=sequence();
assert(q.includes("bajaCotizacion") && !q.includes("bajaFecha"),"La ruta de gestación desde semana 39 debe preguntar cotización, no la fecha de la reforma.");
setAnswers({perfil:"particular",situacionPersonal:"incapacidad",bajaSituacion:"baja_general"});
q=sequence();
assert(q.includes("bajaFecha") && !q.includes("bajaCotizacion"),"La ruta de IT ordinaria debe comprobar la fecha de inicio para aplicar la nueva base reguladora.");
setAnswers({perfil:"particular",situacionPersonal:"incapacidad",bajaSituacion:"baja_general"});
q=sequence();
assert(q.includes("bajaFecha") && q.includes("bajaCotizacion"),"La ruta de IT ordinaria debe preguntar fecha de inicio para aplicar la nueva base reguladora.");
setAnswers({perfil:"particular",situacionPersonal:"cuidados"});
q=sequence();
assert(q.includes("cuidadoPaliativo"),"La ruta de cuidados paliativos debe estar disponible sin pasar por discapacidad.");
setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"crianza",cumeCuidados:"si"});
q=sequence();
assert(q.includes("cumeEdad") && q.includes("cumeTrabajo") && q.includes("cumeReduccion"),"La ruta familiar debe activar preguntas CUME solo cuando hay cuidados de enfermedad grave.");
setAnswers({perfil:"particular",situacionPersonal:"familia",familia:"si",familiaEvento:"titulo_familiar"});
q=sequence();
assert(q.includes("familiaMonoparentalSupuesto") && q.includes("familiaNumerosaNuevoSupuesto") && !q.includes("cumeCuidados") && !q.includes("alimentosImpagados"),"La consulta de títulos familiares no debe activar preguntas de nacimiento, CUME o alimentos.");
setAnswers({perfil:"particular",situacionPersonal:"violencia",tipoViolencia:"violencia_genero",alimentosImpagados:"si"});
q=sequence();
assert(q.includes("alimentosBeneficiario") && q.includes("alimentosResidencia") && q.includes("alimentosRenta"),"La ruta de violencia debe ofrecer el Fondo estatal de alimentos cuando existe impago judicial.");
setAnswers({perfil:"particular",situacionPersonal:"pensiones",pensionesTipo:"viudedad"});
q=sequence();
assert(q.includes("viudedadHijosComunes") && q.includes("viudedadConvivencia") && q.includes("viudedadFormalizacion"),"La ruta de viudedad debe comprobar convivencia y formalización.");
setAnswers({perfil:"particular",situacionPersonal:"duelo"});
q=sequence();
assert(q.includes("dueloSituacion"),"La ruta de duelo debe ofrecer el permiso retribuido de duelo/eutanasia.");
setAnswers({perfil:"particular",situacionPersonal:"empleo",empleoDerecho:"salario"});
q=sequence();
assert(q.includes("empleoDerecho") && !q.includes("empleoTransicionTipo"),"La ruta salarial no debe activar preguntas de conversión contractual.");
setAnswers({perfil:"particular",situacionPersonal:"empleo",empleoDerecho:"estabilidad"});
q=sequence();
assert(q.includes("empleoTransicionTipo") && q.includes("empleoAntiguedad"),"La ruta de transición laboral debe comprobar tipo de conversión y antigüedad cuando proceda.");
console.log("OK: rutas personales, autónomo, empresa, IT especial, CUME, viudedad, duelo, empleo y preguntas condicionales.");

#!/usr/bin/env python3
"""Pruebas de regresión locales para los importadores de Subvenly. No usan red."""
import datetime as dt
import json
import tempfile
import sys
import unittest
from unittest.mock import patch
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import actualizar
import actualizar_licitaciones
import actualizar_ue
import actualizar_cido
import limpiar_cerradas
import vigilar_fuentes
import hashlib


class TestCoberturaBDNS(unittest.TestCase):
    def test_incluye_ayudas_personales_y_sectoriales(self):
        casos = [
            {"descripcion": "Becas para estudios universitarios 2026"},
            {"descripcion": "Subvención nominativa para una asociación local"},
            {"descripcion": "Ayuda extraordinaria para gastos de sepelio"},
            {"descripcion": "Subvención para clubes deportivos de base"},
            {"descripcion": "Ayudas a la modernización de explotaciones ganaderas"},
            {"descripcion": "Programa de accesibilidad y cuidados a personas mayores"},
            {"descripcion": "Subvenciones para rehabilitación energética de viviendas"},
        ]
        for caso in casos:
            with self.subTest(titulo=caso["descripcion"]):
                self.assertTrue(actualizar.relevante(caso))

    def test_excluye_titulos_sin_terminos_de_ayuda(self):
        self.assertFalse(actualizar.relevante({"descripcion": "Anuncio de una reunión ordinaria"}))

    def test_busca_tambien_en_titulo_cooficial(self):
        self.assertTrue(actualizar.relevante({
            "descripcion": "Convocatoria general de subvenciones",
            "descripcionLeng": "Ajuts per a la investigació agrícola",
        }))

    def test_detalle_normaliza_plazo_y_beneficiarios(self):
        raw = {
            "fechaInicioSolicitud": "2026-10-01",
            "fechaFinSolicitud": "2026-10-29",
            "tiposBeneficiarios": [{"descripcion": "Empresas y profesionales"}],
            "presupuestoTotal": 100000,
            "urlBasesReguladoras": "https://example.test/bases.pdf",
            "sedeElectronica": "https://example.test/solicitud",
        }
        result = actualizar.campos_detalle(raw)
        self.assertEqual(result["plazo_inicio"], "2026-10-01")
        self.assertEqual(result["plazo_fin"], "2026-10-29")
        self.assertEqual(result["beneficiarios"], "Empresas y profesionales")


class TestCIDO(unittest.TestCase):
    def fixture_rss(self):
        return """<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <item>
            <title>Ajuts per a la digitalització de negocis locals 2026</title>
            <link>https://cido.diba.cat/subvencions/21573898/ajuts-digitals</link>
            <guid>https://cido.diba.cat/subvencions/21573898/ajuts-digitals</guid>
            <pubDate>Wed, 21 Oct 2026 18:02:51 +0200</pubDate>
            <description><![CDATA[Data de publicació: 21/10/2026 18:02:51 Ens: Ajuntament de Lleida Número de referència: 20261021S1]]></description>
          </item>
          <item>
            <title>Ajuts socials per a famílies 2026</title>
            <link>https://cido.diba.cat/subvencions/21573899/ajuts-socials</link>
            <pubDate>Thu, 22 Oct 2026 09:00:00 +0200</pubDate>
            <description><![CDATA[Ens: Ajuntament de Balaguer Número de referència: 20261022S2]]></description>
          </item>
        </channel></rss>""".encode("utf-8")

    def test_reintenta_descarga_rss_tras_error_temporal(self):
        respuesta = self.fixture_rss()
        with patch.object(actualizar_cido.urllib.request, "urlopen",
                           side_effect=[OSError("conexión rechazada"), __import__("io").BytesIO(respuesta)]), \
             patch.object(actualizar_cido.time, "sleep") as dormir:
            contenido = actualizar_cido.descargar_rss("https://cido.diba.cat/rss/subvencions/subvencions-ens-locals")
        self.assertEqual(contenido, respuesta)
        dormir.assert_called_once_with(2)

    def test_parsea_rss_como_descubrimiento_no_confirmacion_de_plazo(self):
        items = actualizar_cido.parsear_rss(self.fixture_rss(), dt.date(2026, 10, 22))
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["id"], "cido-21573898")
        self.assertEqual(items[0]["n1"], "Local")
        self.assertEqual(items[0]["n2"], "Cataluña")
        self.assertEqual(items[0]["organo"], "Ajuntament de Lleida")
        self.assertEqual(items[0]["fecha"], "2026-10-21")
        self.assertEqual(items[0]["estadoConvocatoria"], "por verificar")
        self.assertTrue(items[0]["link"].startswith("https://cido.diba.cat/subvencions/"))

    def test_normaliza_enlaces_http_del_rss_a_https(self):
        xml = self.fixture_rss().replace(
            b"https://cido.diba.cat/subvencions/",
            b"http://cido.diba.cat/subvencions/",
        )
        items = actualizar_cido.parsear_rss(xml, dt.date(2026, 10, 22))
        self.assertEqual(len(items), 2)
        for item in items:
            self.assertTrue(item["link"].startswith("https://cido.diba.cat/subvencions/"))

    def test_persiste_diagnostico_si_todos_los_feeds_son_irreconocibles(self):
        rss = b"""<?xml version="1.0"?><rss><channel><item>
            <title>Elemento no valido</title>
            <link>https://example.com/convocatoria</link>
        </item></channel></rss>"""
        with tempfile.TemporaryDirectory() as tmp:
            novedades = Path(tmp) / "novedades.json"
            anterior = {"items": [{"id": "bdns-1", "titulo": "Dato anterior"}]}
            novedades.write_text(json.dumps(anterior), encoding="utf-8")
            with patch.object(actualizar_cido, "DATA", tmp), \
                 patch.object(actualizar_cido, "descargar_rss", return_value=rss):
                with self.assertRaisesRegex(RuntimeError, "Ningún RSS del CIDO"):
                    actualizar_cido.main()
            diagnostico = json.loads((Path(tmp) / "_diagnostico_cido.json").read_text(encoding="utf-8"))
            self.assertEqual(diagnostico["estado"], "fallida")
            self.assertEqual(len(diagnostico["errores"]), 2)
            self.assertTrue(diagnostico["datosAnterioresConservados"])
            self.assertEqual(json.loads(novedades.read_text(encoding="utf-8")), anterior)

    def test_clasifica_el_feed_de_becas_segun_el_organismo(self):
        xml = self.fixture_rss().replace(b"Ajuntament de Lleida", b"Generalitat de Catalunya")
        items = actualizar_cido.parsear_rss(
            xml, dt.date(2026, 10, 22),
            feed="https://cido.diba.cat/rss/subvencions/beques",
            nivel_defecto="Otros",
        )
        self.assertEqual(items[0]["n1"], "Autonómica")
        self.assertEqual(items[0]["n2"], "Cataluña")
        self.assertEqual(items[0]["categoriaFuente"], "becas")
        self.assertEqual(items[0]["estadoConvocatoria"], "por verificar")

    def test_merge_preserva_bdns_y_deduplica_cido(self):
        nuevos = actualizar_cido.parsear_rss(self.fixture_rss(), dt.date(2026, 10, 22))
        previo = {"actualizado":"2026-10-21", "items":[
            {"id":"12345","titulo":"BDNS existente","fecha":"2026-10-21","visto":"2026-10-21"},
            {"id":"cido-21573898","titulo":"Versión anterior","fecha":"2026-10-20","visto":"2026-10-20"}
        ]}
        combinado, resumen = actualizar_cido.combinar(previo, nuevos, dt.date(2026, 10, 22))
        ids = [x["id"] for x in combinado["items"]]
        self.assertEqual(ids.count("cido-21573898"), 1)
        self.assertIn("12345", ids)
        actualizado = next(x for x in combinado["items"] if x["id"] == "cido-21573898")
        self.assertEqual(actualizado["titulo"], "Ajuts per a la digitalització de negocis locals 2026")
        self.assertEqual(actualizado["visto"], "2026-10-20")
        self.assertEqual(resumen["nuevas"], 1)

    def test_bdns_no_consulta_el_endpoint_de_detalle_para_cido(self):
        self.assertTrue(actualizar.es_bdns({"id":"123456"}))
        self.assertFalse(actualizar.es_bdns({"id":"cido-123456","fuente":"CIDO"}))
        self.assertFalse(actualizar.es_bdns({"id":"ABC-123"}))


class TestVigilanciaFuentes(unittest.TestCase):
    def test_detecta_cambios_sin_red(self):
        fuente = {"id":"fuente-prueba","url":"https://example.test/ayudas"}
        anterior = {"fuente-prueba":{"estado":"igual","hash":hashlib.sha256(b"antes").hexdigest(),
                                     "texto":"antes","cambios":[],"url":fuente["url"]}}
        with patch.object(vigilar_fuentes, "permitido", return_value=True), patch.object(vigilar_fuentes, "obtener", return_value="después"):
            sid, actual, mensaje = vigilar_fuentes.procesar_fuente(fuente, anterior, "2026-10-22")
        self.assertEqual(sid, "fuente-prueba")
        self.assertEqual(actual["estado"], "cambio")
        self.assertEqual(actual["cambios"][0]["antes"], "antes")
        self.assertIn("cambio", mensaje)

    def test_mantiene_aviso_hasta_revision(self):
        texto = "contenido"
        huella = hashlib.sha256(texto.encode("utf-8")).hexdigest()
        fuente = {"id":"fuente-prueba","url":"https://example.test/ayudas"}
        anterior = {"fuente-prueba":{"estado":"cambio","hash":huella,"texto":texto,"cambios":[{"fecha":"2026-10-21"}]}}
        with patch.object(vigilar_fuentes, "permitido", return_value=True), patch.object(vigilar_fuentes, "obtener", return_value=texto):
            _, actual, _ = vigilar_fuentes.procesar_fuente(fuente, anterior, "2026-10-22")
        self.assertEqual(actual["estado"], "cambio")
        self.assertEqual(len(actual["cambios"]), 1)


class TestConvocatoriasUE(unittest.TestCase):
    def test_error_temporal_de_consulta_ue_no_aborta_el_importador(self):
        with patch.object(actualizar_ue.urllib.request, "urlopen", side_effect=TimeoutError("timeout")):
            anterior = actualizar_ue.ERRORES_CONSULTA
            actualizar_ue.ERRORES_CONSULTA = 0
            try:
                self.assertIsNone(actualizar_ue.consultar("SME", 0))
                self.assertEqual(actualizar_ue.ERRORES_CONSULTA, 1)
            finally:
                actualizar_ue.ERRORES_CONSULTA = anterior

    def test_separa_fecha_detectada_apertura_y_estado(self):
        raw = {
            "metadata": {
                "identifier": ["HORIZON-TEST-01"],
                "title": ["Open call for small businesses"],
                "startDate": ["2027-02-01T00:00:00.000+0000"],
                "deadlineDate": ["2027-05-30T00:00:00.000+0000"],
                "status": ["31094501"],
            },
            "url": "https://example.test/topic",
        }
        item = actualizar_ue.convertir(raw, dt.date(2026, 10, 22))
        self.assertEqual(item["fecha"], "2026-10-22")
        self.assertEqual(item["fechaTipo"], "detectada")
        self.assertEqual(item["plazo_inicio"], "2027-02-01")
        self.assertEqual(item["plazo_fin"], "2027-05-30")
        self.assertEqual(item["estadoConvocatoria"], "próxima")
        self.assertEqual(item["fuente"], "Comisión Europea")


class TestProcedenciaNovedades(unittest.TestCase):
    def test_infiere_fuente_solo_con_identificador_o_url_concluyentes(self):
        casos = [
            ({"id": "934562", "link": "https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/934562"}, "BDNS"),
            ({"id": "cido-21573898", "link": "https://cido.diba.cat/subvencions/21573898"}, "CIDO"),
            ({"id": "UE-HORIZON-TEST", "link": "https://ec.europa.eu/info/funding-tenders/topic-details/test"}, "Comisión Europea"),
        ]
        for item, fuente in casos:
            with self.subTest(fuente=fuente):
                self.assertEqual(actualizar.normalizar_fuente(item)["fuente"], fuente)

    def test_no_inventa_fuente_y_respeta_la_existente(self):
        desconocida = {"id": "convocatoria-x", "link": "https://example.org/ayuda"}
        actualizar.normalizar_fuente(desconocida)
        self.assertNotIn("fuente", desconocida)
        existente = {"id": "123", "fuente": "Organismo verificado"}
        actualizar.normalizar_fuente(existente)
        self.assertEqual(existente["fuente"], "Organismo verificado")


class TestLicitaciones(unittest.TestCase):
    def test_paginacion_pendiente_no_se_registra_como_error(self):
        resumen = actualizar_licitaciones.resumen_fuentes([], ["perfiles", "agregadas"])
        self.assertEqual(resumen["estado"], "parcial")
        self.assertEqual(resumen["fuentesConError"], [])
        self.assertEqual(resumen["fuentesParciales"], ["perfiles", "agregadas"])
        self.assertEqual(resumen["codigo_salida"], 0)

    def test_error_real_se_identifica_y_devuelve_codigo_no_cero(self):
        resumen = actualizar_licitaciones.resumen_fuentes(
            [{"fuente": "perfiles", "error": "timeout"}], ["agregadas"]
        )
        self.assertEqual(resumen["estado"], "parcial")
        self.assertEqual(resumen["fuentesConError"], ["perfiles"])
        self.assertEqual(resumen["fuentesParciales"], ["agregadas"])
        self.assertEqual(resumen["codigo_salida"], 1)

    def test_interfaz_distingue_paginas_pendientes_y_errores(self):
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        inicio = html.index("function renderLic()")
        bloque = html[inicio:inicio + 2200]
        self.assertIn("fuentesParciales", bloque)
        self.assertIn("fuentesConError", bloque)
        self.assertIn("Quedan páginas pendientes de consultar", bloque)
        self.assertIn("No se pudieron consultar estas fuentes", bloque)

    def make_entry(self, status="PUB", deadline="2026-11-16"):
        xml = f'''<entry xmlns="http://www.w3.org/2005/Atom">
          <id>urn:uuid:test-123</id><updated>2026-10-20</updated>
          <title>Servicio de prueba</title><link href="https://example.test/licitacion"/>
          <ContractFolderID>EXP-123</ContractFolderID>
          <ContractFolderStatusCode>{status}</ContractFolderStatusCode>
          <ProcurementProject>
            <Name>Servicio de prueba</Name><TypeCode>2</TypeCode>
            <RealizedLocation><CountrySubentity>Badajoz</CountrySubentity><CountrySubentityCode>ES431</CountrySubentityCode></RealizedLocation>
            <BudgetAmount><TaxExclusiveAmount>1000</TaxExclusiveAmount></BudgetAmount>
            <RequiredCommodityClassification><ItemClassificationCode>55330000</ItemClassificationCode></RequiredCommodityClassification>
          </ProcurementProject>
          <LocatedContractingParty><PartyName><Name>Órgano de prueba</Name></PartyName></LocatedContractingParty>
          <TenderSubmissionDeadlinePeriod><EndDate>{deadline}</EndDate></TenderSubmissionDeadlinePeriod>
        </entry>'''
        return ET.fromstring(xml)

    def test_parsea_licitacion_publicada_en_plazo(self):
        item = actualizar_licitaciones.entrada(self.make_entry(), dt.date(2026, 10, 22), feed="perfiles")
        self.assertIsNotNone(item)
        self.assertEqual(item["id"], "EXP-123")
        self.assertEqual(item["cierre"], "2026-11-16")
        self.assertEqual(item["presupuesto"], 1000)
        self.assertEqual(item["link"], "https://example.test/licitacion")
        self.assertEqual(item["fuente"], "example.test")
        self.assertEqual(item["feed"], "perfiles")
        self.assertEqual(item["estadoEnCaptura"], "PUB")

    def test_normaliza_procedencia_de_registros_historicos(self):
        item = {"id": "EXP-ANTERIOR", "link": "https://www.contractaciopublica.cat/licitacio/123"}
        actualizar_licitaciones.normalizar_procedencia(item)
        self.assertEqual(item["fuente"], "contractaciopublica.cat")
        self.assertEqual(item["feed"], "historico_sin_identificar")
        self.assertEqual(item["estadoEnCaptura"], "PUB")

    def test_no_inventa_dominio_si_el_enlace_no_es_valido(self):
        item = {"id": "EXP-SIN-URL", "link": ""}
        actualizar_licitaciones.normalizar_procedencia(item)
        self.assertEqual(item["fuente"], "no_identificada")
        self.assertEqual(item["feed"], "historico_sin_identificar")
        self.assertEqual(item["estadoEnCaptura"], "PUB")

    def test_excluye_licitacion_no_publicada_o_vencida(self):
        hoy = dt.date(2026, 10, 22)
        self.assertIsNone(actualizar_licitaciones.entrada(self.make_entry(status="PRE"), hoy))
        self.assertIsNone(actualizar_licitaciones.entrada(self.make_entry(deadline="2026-10-01"), hoy))

    def test_recorrer_fixture_atom_sin_red(self):
        entry = ET.tostring(self.make_entry(), encoding="utf-8")
        atom = b'<feed xmlns="http://www.w3.org/2005/Atom">' + entry + b'</feed>'
        rows, pages, next_url, complete = actualizar_licitaciones.recorrer("fixture", "2026-10-01", dt.date(2026, 10, 22), raiz_local=atom, feed="agregadas")
        self.assertEqual(pages, 1)
        self.assertEqual(next_url, "")
        self.assertTrue(complete)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], "EXP-123")
        self.assertEqual(rows[0]["feed"], "agregadas")

    def test_recorrer_guarda_cursor_si_alcanza_limite_de_paginas(self):
        atom = '''<feed xmlns="http://www.w3.org/2005/Atom">
          <entry><id>urn:uuid:test</id><updated>2026-10-20</updated>
            <title>Servicio de prueba</title><link href="https://example.test/licitacion"/>
            <ContractFolderID>EXP-123</ContractFolderID><ContractFolderStatusCode>PUB</ContractFolderStatusCode>
            <ProcurementProject><Name>Servicio de prueba</Name><TypeCode>2</TypeCode>
              <RealizedLocation><CountrySubentity>Badajoz</CountrySubentity><CountrySubentityCode>ES431</CountrySubentityCode></RealizedLocation>
              <BudgetAmount><TaxExclusiveAmount>1000</TaxExclusiveAmount></BudgetAmount>
            </ProcurementProject>
            <LocatedContractingParty><PartyName><Name>Órgano de prueba</Name></PartyName></LocatedContractingParty>
            <TenderSubmissionDeadlinePeriod><EndDate>2026-11-16</EndDate></TenderSubmissionDeadlinePeriod>
          </entry>
          <link rel="next" href="https://example.test/page2"/>
        </feed>'''.encode("utf-8")
        with patch.object(actualizar_licitaciones, "MAX_FICHEROS", 1), patch.object(actualizar_licitaciones, "leer_url", return_value=atom):
            rows, pages, next_url, complete = actualizar_licitaciones.recorrer("https://example.test/page1", "2026-10-01", dt.date(2026, 10, 22))
        self.assertEqual(pages, 1)
        self.assertEqual(next_url, "https://example.test/page2")
        self.assertFalse(complete)
        self.assertEqual(len(rows), 1)


class TestRetencionNovedades(unittest.TestCase):
    def _catalogo_grande(self, hoy):
        reciente = hoy.isoformat()
        fecha_cido = (hoy - dt.timedelta(days=30)).isoformat()
        items = []
        for i in range(2851):
            ident = str(900000 + i)
            items.append({
                "id": ident, "fuente": "BDNS", "fecha": reciente,
                "visto": reciente, "titulo": f"Ayuda BDNS {i}",
                "link": f"https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/{ident}",
            })
        for i in range(230):
            items.append({
                "id": f"UE-ANTERIOR-{i}", "fuente": "Comisión Europea",
                "fecha": reciente, "visto": reciente, "titulo": f"Convocatoria UE {i}",
                "link": f"https://ec.europa.eu/info/funding-tenders/topic-details/test-{i}",
            })
        ids_cido = {f"cido-{i:04d}" for i in range(1139)}
        for ident in ids_cido:
            items.append({
                "id": ident, "fuente": "CIDO", "fecha": fecha_cido,
                "visto": fecha_cido, "titulo": f"Ajut local {ident}",
                "link": f"https://cido.diba.cat/subvencions/{ident[5:]}",
                "estadoConvocatoria": "por verificar",
            })
        return items, ids_cido

    def test_bdns_no_recorta_catalogo_superior_a_4000(self):
        hoy = dt.date.today()
        items, ids_cido = self._catalogo_grande(hoy)
        fixture = [{
            "numeroConvocatoria": "9999999",
            "descripcion": "Subvención de prueba para empresas",
            "descripcionLeng": "Subvenció de prova per a empreses",
            "nivel1": "ESTATAL",
            "nivel2": "ESPAÑA",
            "nivel3": "Administración de prueba",
            "fechaRecepcion": hoy.isoformat(),
        }]

        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "novedades.json").write_text(
                json.dumps({"estadoActualizacion": "correcta", "items": items}),
                encoding="utf-8",
            )
            fixture_path = Path(tmp) / "bdns-fixture.json"
            fixture_path.write_text(json.dumps({"content": fixture}), encoding="utf-8")
            with patch.object(actualizar, "DATA", tmp), \
                 patch.object(actualizar, "MAX_DETALLES", 0), \
                 patch.object(sys, "argv", ["actualizar.py", "--fixture", str(fixture_path)]):
                self.assertEqual(actualizar.main(), 0)

            salida = json.loads((Path(tmp) / "novedades.json").read_text(encoding="utf-8"))
            ids_guardados = {item["id"] for item in salida["items"]}
            self.assertEqual(len(salida["items"]), 4221)
            self.assertTrue(ids_cido.issubset(ids_guardados))
            self.assertIn("9999999", ids_guardados)

    def test_ue_no_recorta_registros_cido_al_superar_4000(self):
        hoy = dt.date.today()
        items, ids_cido = self._catalogo_grande(hoy)
        reciente = hoy.isoformat()
        respuesta = {"results": [{
            "metadata": {
                "identifier": ["HORIZON-TEST-NEW"],
                "title": ["Nueva convocatoria UE de prueba"],
                "startDate": [reciente + "T00:00:00.000+0000"],
                "deadlineDate": [(hoy + dt.timedelta(days=30)).isoformat() + "T00:00:00.000+0000"],
                "status": ["31094502"],
            }
        }]}

        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "novedades.json").write_text(
                json.dumps({"estadoActualizacion": "correcta", "items": items}),
                encoding="utf-8",
            )
            with patch.object(actualizar, "DATA", tmp), \
                 patch.object(actualizar_ue, "BUSQUEDAS", ["SME"]), \
                 patch.object(actualizar_ue, "PAGINAS", 1), \
                 patch.object(actualizar_ue, "consultar", return_value=respuesta):
                self.assertEqual(actualizar_ue.main(), 0)

            salida = json.loads((Path(tmp) / "novedades.json").read_text(encoding="utf-8"))
            ids_guardados = {item["id"] for item in salida["items"]}
            self.assertEqual(len(salida["items"]), 4221)
            self.assertTrue(ids_cido.issubset(ids_guardados))
            self.assertIn("UE-HORIZON-TEST-NEW", ids_guardados)


class TestLimpiezaConvocatoriasCerradas(unittest.TestCase):
    def test_retira_cerradas_y_conserva_abiertas_o_futuras(self):
        hoy = dt.date(2026, 12, 3)
        items = [
            {"id": "cerrada", "estadoConvocatoria": "cerrada"},
            {"id": "vencida", "plazo_fin": "2026-11-30"},
            {"id": "pendiente-vencida", "pend": True, "cierre": "2026-11-30"},
            {"id": "abierta", "plazo_fin": "2026-12-10"},
            {"id": "futura", "pend": True, "cierre": "2027-01-30"},
            {"id": "permanente", "perm": True},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            ruta = Path(tmp) / "novedades.json"
            ruta.write_text(json.dumps({"items": items, "estadoActualizacion": "correcta"}), encoding="utf-8")
            self.assertEqual(limpiar_cerradas.limpiar_archivo(ruta, hoy), 3)
            salida = json.loads(ruta.read_text(encoding="utf-8"))
            self.assertEqual({x["id"] for x in salida["items"]}, {"abierta", "futura", "permanente"})
            self.assertEqual(salida["estadoActualizacion"], "correcta")

    def test_retira_licitaciones_vencidas_y_conserva_abiertas(self):
        hoy = dt.date(2026, 12, 5)
        items = [
            {"id": "licitacion-vencida", "cierre": "2026-12-03"},
            {"id": "licitacion-abierta", "cierre": "2026-12-12"},
            {"id": "licitacion-sin-cierre", "titulo": "Plazo por confirmar"},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            ruta = Path(tmp) / "licitaciones.json"
            ruta.write_text(json.dumps({"items": items, "estadoActualizacion": "parcial", "fuentesParciales": ["perfil"]}), encoding="utf-8")
            self.assertEqual(limpiar_cerradas.limpiar_archivo(ruta, hoy), 1)
            salida = json.loads(ruta.read_text(encoding="utf-8"))
            self.assertEqual({x["id"] for x in salida["items"]}, {"licitacion-abierta", "licitacion-sin-cierre"})
            self.assertEqual(salida["estadoActualizacion"], "parcial")
            self.assertEqual(salida["fuentesParciales"], ["perfil"])


class TestDecodificacionBDNS(unittest.TestCase):
    def test_decodifica_cp1252(self):
        raw = '{"descripcion":"Subvención para autónomos"}'.encode("cp1252")
        self.assertEqual(actualizar.decodificar_json_respuesta(raw), {"descripcion": "Subvención para autónomos"})

    def test_decodifica_utf8_con_bom(self):
        raw = b'\xef\xbb\xbf{"descripcion":"Ayuda"}'
        self.assertEqual(actualizar.decodificar_json_respuesta(raw), {"descripcion": "Ayuda"})

    def test_detecta_convocatoria_cerrada(self):
        hoy = dt.date(2026, 12, 3)
        self.assertTrue(actualizar.convocatoria_cerrada({"estadoConvocatoria": "cerrada"}, hoy))
        self.assertTrue(actualizar.convocatoria_cerrada({"plazo_fin": "2026-11-30"}, hoy))
        self.assertFalse(actualizar.convocatoria_cerrada({"plazo_fin": "2026-12-10"}, hoy))


if __name__ == "__main__":
    unittest.main(verbosity=2)
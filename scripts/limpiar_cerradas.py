#!/usr/bin/env python3
"""Retira del catálogo activo las convocatorias cerradas o con plazo vencido."""
import datetime as dt
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


def normalizar(valor):
    return "".join(
        c for c in unicodedata.normalize("NFD", str(valor or "").casefold())
        if unicodedata.category(c) != "Mn"
    )


def esta_cerrada(item, hoy=None, ahora=None):
    """No conserva convocatorias cerradas; las ayudas permanentes o futuras siguen."""
    hoy = hoy or dt.date.today()
    ahora = ahora or dt.datetime.now(dt.timezone.utc)
    if not isinstance(item, dict):
        return False
    if item.get("cerrada") is True:
        return True
    estado = normalizar(item.get("estadoConvocatoria") or item.get("estadoManual") or "")
    if any(x in estado for x in ("cerrada", "cerrado", "fuera de plazo", "plazo vencido", "fin de plazo", "agotamiento de credito", "no se debe presentar como abierta")):
        return True
    fin = str(item.get("plazo_fin") or item.get("cierre") or "")[:10]
    try:
        if fin and dt.date.fromisoformat(fin) < hoy:
            return True
    except ValueError:
        pass
    fecha_hora = str(item.get("cierreFechaHora") or "")
    if fecha_hora:
        try:
            limite = dt.datetime.fromisoformat(fecha_hora.replace("Z", "+00:00"))
            if limite.tzinfo is None:
                limite = limite.replace(tzinfo=dt.timezone.utc)
            if limite < ahora:
                return True
        except ValueError:
            pass
    if item.get("pend") is True:
        return False
    return False


def limpiar_archivo(ruta, hoy=None, ahora=None):
    ruta = Path(ruta)
    if not ruta.exists():
        return 0
    try:
        datos = json.loads(ruta.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError("No se pudo leer {}: {}".format(ruta, exc))
    if isinstance(datos, list):
        originales = len(datos)
        datos = [x for x in datos if not esta_cerrada(x, hoy, ahora)]
    elif isinstance(datos, dict) and isinstance(datos.get("items"), list):
        originales = len(datos["items"])
        datos["items"] = [x for x in datos["items"] if not esta_cerrada(x, hoy, ahora)]
    else:
        return 0
    retiradas = originales - (len(datos) if isinstance(datos, list) else len(datos["items"]))
    if retiradas:
        ruta.write_text(json.dumps(datos, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return retiradas


def main():
    total = 0
    for nombre in ("fichas.json", "novedades.json", "licitaciones.json"):
        retiradas = limpiar_archivo(DATA / nombre)
        total += retiradas
        print("{}: {} convocatorias cerradas retiradas".format(nombre, retiradas))
    print("Total retiradas: {}".format(total))
    return 0


if __name__ == "__main__":
    sys.exit(main())

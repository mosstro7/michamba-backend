# Tanda J: genera los avatares (iniciales sobre color, sin personas) y los
# documentos "DOCUMENTO DE DEMOSTRACIÓN" que usa cargar-juego.mjs.
#
#   python scripts/demo/generar-assets.py [--assets ..\demo-assets]
#
# Necesita Pillow (pip install pillow). No pisa las fotos de pedidos: esas las
# baja Juan a <assets>\pedidos\ (ver LEEME.txt que deja este script).
import argparse
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FUENTES = {
    'negrita': ['C:/Windows/Fonts/segoeuib.ttf', 'C:/Windows/Fonts/arialbd.ttf', 'DejaVuSans-Bold.ttf'],
    'normal': ['C:/Windows/Fonts/segoeui.ttf', 'C:/Windows/Fonts/arial.ttf', 'DejaVuSans.ttf'],
}

# Mismos personajes con foto que PERSONAJES_JUEGO (avatar: true) en datos.mjs.
AVATARES = {
    'natali': ('Natalí', 'Ferreyra', '#0F766E'),
    'alberto': ('Alberto', 'Sosa', '#1D4ED8'),
    'martin': ('Martín', 'Acosta', '#B45309'),
    'ramiro': ('Ramiro', 'Medina', '#7C3AED'),
    'carla': ('Carla', 'Ríos', '#BE185D'),
}

DOCUMENTOS = {
    'doc-matricula': {
        'titulo': 'MATRÍCULA PROFESIONAL',
        'campos': [
            ('Titular', 'Alberto Sosa'),
            ('Especialidad', 'Plomería y gas'),
            ('Número', 'DEMO-0001'),
            ('Vigencia', 'Sin validez'),
        ],
    },
    'doc-certificado': {
        'titulo': 'CERTIFICADO DE CURSO',
        'campos': [
            ('Titular', 'Martín Acosta'),
            ('Curso', 'Carpintería de muebles'),
            ('Número', 'DEMO-0002'),
            ('Carga horaria', 'Sin validez'),
        ],
    },
}

FOTOS_PEDIDOS = ['aire', 'enchufe', 'flexible', 'mesa', 'pared', 'pileta', 'placard', 'termotanque']

# J-05: foto del pedido "que no corresponde" (Flete de un sillón). La genera
# este script: una camioneta de atrás con una patente inventada e imposible
# (ZZ 999 ZZ no es un formato argentino válido), un sillón al lado, sin marcas
# ni personas. Se guarda en <assets>\pedidos\flete.png.
PATENTE_FLETE = 'ZZ 999 ZZ'


def foto_flete(destino):
    ancho, alto = 1280, 960
    img = Image.new('RGB', (ancho, alto), (196, 214, 228))
    d = ImageDraw.Draw(img)
    # Pared de fondo y vereda.
    d.rectangle([0, 0, ancho, 520], fill=(214, 200, 180))
    for y in range(40, 520, 60):
        d.line([0, y, ancho, y], fill=(200, 186, 166), width=3)
    d.rectangle([0, 520, ancho, 600], fill=(170, 170, 165))
    d.rectangle([0, 600, ancho, alto], fill=(90, 92, 96))
    for x in range(0, ancho, 160):
        d.line([x, 520, x + 40, 600], fill=(150, 150, 146), width=3)
    # Camioneta de atrás: caja, puertas, luces, paragolpes y ruedas.
    cx0, cx1 = 140, 760
    d.rounded_rectangle([cx0, 150, cx1, 760], radius=28, fill=(236, 238, 240), outline=(70, 70, 75), width=6)
    d.line([(cx0 + cx1) / 2, 170, (cx0 + cx1) / 2, 650], fill=(120, 122, 128), width=5)
    for x in ((cx0 + cx1) / 2 - 40, (cx0 + cx1) / 2 + 20):
        d.rounded_rectangle([x, 380, x + 20, 450], radius=6, fill=(110, 112, 118))
    d.rectangle([cx0 + 20, 190, cx0 + 140, 300], fill=(150, 180, 205), outline=(70, 70, 75), width=4)
    d.rectangle([cx1 - 140, 190, cx1 - 20, 300], fill=(150, 180, 205), outline=(70, 70, 75), width=4)
    d.rounded_rectangle([cx0 + 10, 560, cx0 + 70, 640], radius=8, fill=(200, 40, 40))
    d.rounded_rectangle([cx1 - 70, 560, cx1 - 10, 640], radius=8, fill=(200, 40, 40))
    d.rounded_rectangle([cx0 - 20, 690, cx1 + 20, 750], radius=12, fill=(60, 62, 66))
    for x in (cx0 + 40, cx1 - 160):
        d.rounded_rectangle([x, 740, x + 120, 830], radius=20, fill=(30, 30, 32))
    # Patente inventada (fondo blanco, franja azul superior), centrada.
    px0, px1, py0, py1 = (cx0 + cx1) / 2 - 170, (cx0 + cx1) / 2 + 170, 662, 742
    d.rounded_rectangle([px0, py0 - 30, px1, py1 - 30], radius=10, fill=(250, 250, 250), outline=(20, 20, 20), width=4)
    d.rectangle([px0 + 4, py0 - 26, px1 - 4, py0 - 6], fill=(30, 64, 160))
    centrado(d, ((px0 + px1) / 2, (py0 + py1) / 2 - 18), PATENTE_FLETE, fuente('negrita', 52), (20, 20, 20))
    # Sillón de dos cuerpos en la vereda.
    sx0, sy0 = 850, 470
    color, oscuro = (120, 86, 160), (92, 64, 126)
    d.rounded_rectangle([sx0, sy0, sx0 + 360, sy0 + 130], radius=26, fill=oscuro)
    d.rounded_rectangle([sx0 + 20, sy0 + 100, sx0 + 175, sy0 + 190], radius=18, fill=color)
    d.rounded_rectangle([sx0 + 185, sy0 + 100, sx0 + 340, sy0 + 190], radius=18, fill=color)
    d.rounded_rectangle([sx0 - 30, sy0 + 70, sx0 + 30, sy0 + 220], radius=20, fill=oscuro)
    d.rounded_rectangle([sx0 + 330, sy0 + 70, sx0 + 390, sy0 + 220], radius=20, fill=oscuro)
    d.rectangle([sx0 + 10, sy0 + 200, sx0 + 350, sy0 + 230], fill=oscuro)
    for x in (sx0, sx0 + 340):
        d.rectangle([x, sy0 + 230, x + 20, sy0 + 260], fill=(60, 45, 30))
    img.save(destino, 'PNG', optimize=True)


def fuente(tipo, tam):
    for f in FUENTES[tipo]:
        try:
            return ImageFont.truetype(f, tam)
        except OSError:
            continue
    sys.exit('No encontré una fuente TrueType (Segoe UI, Arial o DejaVu).')


def centrado(draw, xy, texto, f, relleno):
    caja = draw.textbbox((0, 0), texto, font=f)
    ancho, alto = caja[2] - caja[0], caja[3] - caja[1]
    draw.text((xy[0] - ancho / 2 - caja[0], xy[1] - alto / 2 - caja[1]), texto, font=f, fill=relleno)


def mezclar(hex_color, blanco):
    r, g, b = (int(hex_color[i:i + 2], 16) for i in (1, 3, 5))
    return tuple(round(c + (255 - c) * blanco) for c in (r, g, b))


def avatar(nombre, apellido, color, destino):
    lado = 512
    img = Image.new('RGB', (lado, lado), mezclar(color, 0.0))
    d = ImageDraw.Draw(img)
    # Dibujo geométrico suave de fondo (círculos concéntricos), sin figuras humanas.
    for i, radio in enumerate(range(lado, 0, -64)):
        d.ellipse([lado - radio, lado - radio, lado + radio, lado + radio], fill=mezclar(color, 0.06 * (i % 2)))
    iniciales = (nombre[0] + apellido[0]).upper()
    centrado(d, (lado / 2, lado / 2), iniciales, fuente('negrita', 220), (255, 255, 255))
    img.save(destino, 'PNG', optimize=True)


def documento(clave, datos, destino):
    ancho, alto = 1400, 980
    img = Image.new('RGB', (ancho, alto), (250, 250, 247))
    d = ImageDraw.Draw(img)
    d.rectangle([30, 30, ancho - 30, alto - 30], outline=(60, 60, 60), width=6)
    d.rectangle([48, 48, ancho - 48, alto - 48], outline=(160, 160, 160), width=2)
    centrado(d, (ancho / 2, 140), datos['titulo'], fuente('negrita', 64), (30, 30, 30))
    centrado(d, (ancho / 2, 215), 'Mi Chamba · documento de prueba para la demo', fuente('normal', 34), (90, 90, 90))
    y = 330
    for etiqueta, valor in datos['campos']:
        d.text((150, y), f'{etiqueta}:', font=fuente('negrita', 44), fill=(40, 40, 40))
        d.text((560, y), valor, font=fuente('normal', 44), fill=(40, 40, 40))
        y += 95
    centrado(d, (ancho / 2, alto - 110), 'SIN VALIDEZ LEGAL. Generado para la presentación del proyecto.', fuente('negrita', 32), (185, 28, 28))
    # Marca de agua en diagonal.
    marca = Image.new('RGBA', (ancho, alto), (0, 0, 0, 0))
    dm = ImageDraw.Draw(marca)
    centrado(dm, (ancho / 2, alto / 2), 'DOCUMENTO DE DEMOSTRACIÓN', fuente('negrita', 82), (220, 38, 38, 90))
    marca = marca.rotate(math.degrees(math.atan2(alto, ancho)), resample=Image.BICUBIC)
    img = Image.alpha_composite(img.convert('RGBA'), marca).convert('RGB')
    img.save(destino, 'PNG', optimize=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--assets', default=os.path.join(RAIZ, '..', 'demo-assets'))
    assets = os.path.abspath(p.parse_args().assets)
    for sub in ('avatares', 'documentos', 'pedidos'):
        os.makedirs(os.path.join(assets, sub), exist_ok=True)
    for clave, (nombre, apellido, color) in AVATARES.items():
        destino = os.path.join(assets, 'avatares', f'{clave}.png')
        avatar(nombre, apellido, color, destino)
        print(f'avatar     {destino}')
    for clave, datos in DOCUMENTOS.items():
        destino = os.path.join(assets, 'documentos', f'{clave}.png')
        documento(clave, datos, destino)
        print(f'documento  {destino}')
    destino = os.path.join(assets, 'pedidos', 'flete.png')
    foto_flete(destino)
    print(f'flete      {destino}')
    leeme = os.path.join(assets, 'pedidos', 'LEEME.txt')
    with open(leeme, 'w', encoding='utf-8') as f:
        f.write('Fotos de pedidos para cargar-juego.mjs (Pexels o Unsplash: objetos, sin personas ni marcas).\n')
        f.write('Formato jpg, jpeg, png o webp, hasta 5 MB. Si falta alguna, el pedido se carga sin foto.\n\n')
        for nombre in FOTOS_PEDIDOS:
            f.write(f'{nombre}.jpg\n')
        f.write('\nflete.png la genera generar-assets.py (patente inventada ZZ 999 ZZ).\n')
    print(f'lista      {leeme}')


if __name__ == '__main__':
    main()

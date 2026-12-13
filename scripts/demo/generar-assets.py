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
    leeme = os.path.join(assets, 'pedidos', 'LEEME.txt')
    with open(leeme, 'w', encoding='utf-8') as f:
        f.write('Fotos de pedidos para cargar-juego.mjs (Pexels o Unsplash: objetos, sin personas ni marcas).\n')
        f.write('Formato jpg, jpeg, png o webp, hasta 5 MB. Si falta alguna, el pedido se carga sin foto.\n\n')
        for nombre in FOTOS_PEDIDOS:
            f.write(f'{nombre}.jpg\n')
    print(f'lista      {leeme}')


if __name__ == '__main__':
    main()

// Tanda J: contenido de la demo (guion, sección 3). Todo inventado: nombres,
// apellidos, teléfonos y textos son ficticios. Se edita acá sin tocar el plan.

/** Las 14 categorías del seed (los ids se piden a GET /categories al cargar). */
export const CATEGORIAS = [
  'Aire acondicionado',
  'Albañilería',
  'Carpintería',
  'Cerrajería',
  'Computación',
  'Electricidad',
  'Gas',
  'Herrería',
  'Jardinería',
  'Limpieza',
  'Mudanzas',
  'Pintura',
  'Plomería',
  'Techos e impermeabilización',
];

/**
 * Juegos de cuentas. Mismos nombres visibles en todos; cambia el email.
 * demo y reserva usan @demo.test para sobrevivir a la purga de @prueba.test
 * del 20/12 (limpieza-j --modo filtrado --patron %@prueba.test).
 */
export const JUEGOS = {
  demo: { dominio: 'demo.test', sufijo: '' },
  'ensayo-1': { dominio: 'prueba.test', sufijo: '.ensayo1' },
  'ensayo-2': { dominio: 'prueba.test', sufijo: '.ensayo2' },
  video: { dominio: 'prueba.test', sufijo: '.video' },
  reserva: { dominio: 'demo.test', sufijo: '.reserva' },
};

/** Escenografía compartida (D6 y relleno): se carga una sola vez. */
export const ESCENOGRAFIA = { dominio: 'demo.test', sufijo: '' };

// ---------------------------------------------------------------- escenografía

export const PERSONAJES_ESCENOGRAFIA = {
  valeria: {
    nombre: 'Valeria',
    apellido: 'Gómez',
    rol: 'CLIENTE',
    barrio: 'Colegiales',
    telefono: '11 5555-0201',
  },
  jorge: {
    nombre: 'Jorge',
    apellido: 'Benítez',
    rol: 'CLIENTE',
    barrio: 'Núñez',
    telefono: '11 5555-0202',
  },
  carolina: {
    nombre: 'Carolina',
    apellido: 'Paz',
    rol: 'CLIENTE',
    barrio: 'San Telmo',
    telefono: '11 5555-0203',
  },
  federico: {
    nombre: 'Federico',
    apellido: 'Ruiz',
    rol: 'CLIENTE',
    barrio: 'Parque Chacabuco',
    telefono: '11 5555-0204',
  },
  gustavo: {
    nombre: 'Gustavo',
    apellido: 'Ledesma',
    rol: 'ESPECIALISTA',
    barrio: 'Balvanera',
    telefono: '11 5555-0205',
    oficios: ['Electricidad'],
    especialidad: 'Electricista',
    experiencia: '6 años',
    descripcion:
      'Instalaciones eléctricas domiciliarias, tableros y tomacorrientes.',
  },
};

/**
 * D6: 13 pedidos ABIERTOS de varios rubros y barrios. carp1..carp5 son los de
 * las 5 propuestas de Martín (D4). Incluye Aire acondicionado y un rubro ajeno
 * a Alberto (Electricidad, Pintura, Cerrajería).
 */
export const PEDIDOS_ESCENOGRAFIA = [
  {
    clave: 'carp1',
    cliente: 'valeria',
    categoria: 'Carpintería',
    titulo: 'Cajonera que se traba',
    descripcion:
      'Tengo una cajonera de madera de cuatro cajones; los dos de abajo se traban y hay que forzarlos para abrir. Creo que son las guías.',
    costoAproximado: 25000,
  },
  {
    clave: 'carp2',
    cliente: 'jorge',
    categoria: 'Carpintería',
    titulo: 'Estante flotante para el living',
    descripcion:
      'Quiero colocar un estante flotante de 1,20 m en una pared de ladrillo hueco, para libros. Tengo la madera, falta el herraje y la colocación.',
    costoAproximado: 30000,
  },
  {
    clave: 'carp3',
    cliente: 'carolina',
    categoria: 'Carpintería',
    titulo: 'Puerta de alacena descolgada',
    descripcion:
      'Una puerta de la alacena de la cocina quedó colgando de una sola bisagra. Hay que cambiar las bisagras y regularla.',
    costoAproximado: 20000,
  },
  {
    clave: 'carp4',
    cliente: 'federico',
    categoria: 'Carpintería',
    titulo: 'Restaurar mesa de madera',
    descripcion:
      'Mesa de comedor de madera maciza con la superficie rayada y una pata floja. Busco lijado, barnizado y ajuste de la pata.',
    costoAproximado: 80000,
    foto: 'mesa',
  },
  {
    clave: 'carp5',
    cliente: 'valeria',
    categoria: 'Carpintería',
    titulo: 'Zócalos de madera despegados',
    descripcion:
      'En el pasillo y en un dormitorio se despegaron unos 6 metros de zócalo de madera. Hay que volver a fijarlos y masillar.',
    costoAproximado: 28000,
  },
  {
    clave: 'aire',
    cliente: 'jorge',
    categoria: 'Aire acondicionado',
    titulo: 'Instalación de split de 3000 frigorías',
    descripcion:
      'Compré un split frío/calor de 3000 frigorías. Necesito la instalación en un dormitorio de un segundo piso; la unidad exterior va al balcón.',
    costoAproximado: 120000,
    foto: 'aire',
  },
  {
    clave: 'elec',
    cliente: 'carolina',
    categoria: 'Electricidad',
    titulo: 'Tomacorrientes que hacen chispa',
    descripcion:
      'Dos tomacorrientes de la cocina hacen chispa al enchufar y uno está flojo. Quiero cambiarlos y que revisen la instalación.',
    costoAproximado: 35000,
    foto: 'enchufe',
  },
  {
    clave: 'plom1',
    cliente: 'federico',
    categoria: 'Plomería',
    titulo: 'Pérdida debajo de la pileta de la cocina',
    descripcion:
      'Gotea debajo de la pileta de la cocina, parece el sifón o la conexión del desagüe. El mueble de abajo ya se está hinchando.',
    costoAproximado: 25000,
    foto: 'pileta',
  },
  {
    clave: 'plom2',
    cliente: 'valeria',
    categoria: 'Plomería',
    titulo: 'Inodoro que pierde agua todo el tiempo',
    descripcion:
      'El depósito del inodoro no corta y el agua corre todo el día. Es un depósito de colgar, bastante viejo.',
    costoAproximado: 22000,
  },
  {
    clave: 'plom3',
    cliente: 'jorge',
    categoria: 'Plomería',
    titulo: 'Destapar desagüe de la ducha',
    descripcion:
      'El desagüe de la ducha tarda muchísimo en drenar. Probé con productos y no mejoró.',
    costoAproximado: 18000,
  },
  {
    clave: 'gas1',
    cliente: 'carolina',
    categoria: 'Gas',
    titulo: 'Calefactor que no enciende',
    descripcion:
      'El calefactor tiro balanceado del living no prende el piloto. Necesito revisión y, si hace falta, cambio de termocupla.',
    costoAproximado: 30000,
  },
  {
    clave: 'pint',
    cliente: 'federico',
    categoria: 'Pintura',
    titulo: 'Pintar habitación de 3 x 4',
    descripcion:
      'Pintar paredes y techo de un dormitorio de 3 x 4 m. Hay una mancha de humedad vieja en una esquina que ya está seca.',
    costoAproximado: 90000,
    foto: 'pared',
  },
  {
    clave: 'cerr',
    cliente: 'jorge',
    categoria: 'Cerrajería',
    titulo: 'Cambio de cerradura de la puerta de entrada',
    descripcion:
      'Quiero cambiar la cerradura de la puerta de entrada del departamento por una de doble paleta.',
    costoAproximado: 45000,
  },
];

/** D7 compartido: Gustavo propone, Carolina abre el chat, Gustavo propone arreglar por fuera y Carolina lo reporta. */
export const REPORTE_ESCENOGRAFIA = {
  pedido: 'elec',
  esp: 'gustavo',
  cliente: 'carolina',
  propuesta: {
    precio: 30000,
    mensaje: 'Puedo pasar mañana a la mañana con los tomacorrientes nuevos.',
  },
  mensajes: [
    { actor: 'carolina', texto: 'Hola Gustavo, ¿podrías venir mañana?' },
    {
      actor: 'gustavo',
      texto:
        'Sí, pero pasame tu WhatsApp y lo arreglamos por fuera de la app, te sale más barato.',
    },
  ],
  motivo: 'Me pidió seguir por WhatsApp y cobrar por fuera de la plataforma.',
};

// ---------------------------------------------------------------- por juego

export const PERSONAJES_JUEGO = {
  natali: {
    nombre: 'Natalí',
    apellido: 'Ferreyra',
    rol: 'CLIENTE',
    barrio: 'Caballito',
    telefono: '11 5555-0101',
    avatar: true,
  },
  alberto: {
    nombre: 'Alberto',
    apellido: 'Sosa',
    rol: 'ESPECIALISTA',
    barrio: 'Almagro',
    telefono: '11 5555-0102',
    avatar: true,
    oficios: ['Plomería', 'Gas'],
    especialidad: 'Plomero y gasista matriculado',
    experiencia: '18 años',
    descripcion:
      'Plomería y gas en casas y departamentos: pérdidas, termotanques, calefones y conexiones de cocina. Trabajo prolijo y con garantía.',
  },
  martin: {
    nombre: 'Martín',
    apellido: 'Acosta',
    rol: 'ESPECIALISTA',
    barrio: 'Villa Crespo',
    telefono: '11 5555-0103',
    avatar: true,
    oficios: ['Carpintería'],
    especialidad: 'Carpintero',
    experiencia: '4 años',
    descripcion:
      'Arreglos de muebles, placares y puertas. Hago presupuestos sin cargo.',
  },
  ramiro: {
    nombre: 'Ramiro',
    apellido: 'Medina',
    rol: 'ESPECIALISTA',
    barrio: 'Boedo',
    telefono: '11 5555-0104',
    avatar: true,
    oficios: ['Carpintería'],
    especialidad: 'Carpintero de obra y muebles',
    experiencia: '10 años',
    descripcion:
      'Placares, puertas y muebles a medida. Reparaciones en el día.',
  },
  carla: {
    nombre: 'Carla',
    apellido: 'Ríos',
    rol: 'ESPECIALISTA',
    barrio: 'Flores',
    telefono: '11 5555-0105',
    avatar: true,
    oficios: ['Pintura'],
    especialidad: 'Pintora',
    experiencia: '7 años',
    descripcion: 'Pintura de interiores y exteriores, tratamiento de humedad.',
  },
  lucia: {
    nombre: 'Lucía',
    apellido: 'Paredes',
    rol: 'CLIENTE',
    barrio: 'Palermo',
    telefono: '11 5555-0106',
  },
  diego: {
    nombre: 'Diego',
    apellido: 'Herrera',
    rol: 'CLIENTE',
    barrio: 'Villa Urquiza',
    telefono: '11 5555-0107',
  },
  sofia: {
    nombre: 'Sofía',
    apellido: 'Molina',
    rol: 'CLIENTE',
    barrio: 'Belgrano',
    telefono: '11 5555-0108',
  },
  hernan: {
    nombre: 'Hernán',
    apellido: 'Quiroga',
    rol: 'CLIENTE',
    barrio: 'Saavedra',
    telefono: '11 5555-0109',
  },
};

/** Documentos de verificación (D5 aprobado, D4 pendiente). */
export const VERIFICACIONES = [
  {
    actor: 'alberto',
    tipo: 'MATRICULA',
    archivo: 'documentos/doc-matricula',
    aprobar: true,
  },
  {
    actor: 'martin',
    tipo: 'CERTIFICADO',
    archivo: 'documentos/doc-certificado',
    aprobar: false,
  },
];

/**
 * Trabajos previos, ya terminados. Alberto: 5, 5, 5, 5, 5 y 4 (cortado) = 4,83
 * con 6 puntajes; Natalí es el cliente con dos trabajos. Natalí recibe 5, 5 y 4
 * = 4,67 (Alberto ×2 y Carla).
 * cortado: el cliente cancela con el pedido EN_PROGRESO (CANCELADO_POR_CLIENTE)
 * y deja la reseña con POST /calificaciones.
 */
export const TRABAJOS_PREVIOS = [
  {
    clave: 'h1',
    cliente: 'natali',
    esp: 'alberto',
    categoria: 'Plomería',
    titulo: 'Pérdida en la canilla de la cocina',
    descripcion:
      'La canilla monocomando de la cocina gotea aunque esté cerrada.',
    precio: 18000,
    mensaje:
      'Cambio el cartucho de la monocomando; si hace falta, la canilla completa.',
    aEsp: {
      puntuacion: 5,
      comentario:
        'Rápido y prolijo. Dejó todo limpio y explicó qué había pasado.',
    },
    aCliente: {
      puntuacion: 5,
      comentario: 'Muy clara con lo que necesitaba y puntual.',
    },
  },
  {
    clave: 'h2',
    cliente: 'natali',
    esp: 'alberto',
    categoria: 'Gas',
    titulo: 'Revisión de la conexión de gas de la cocina',
    descripcion:
      'Siento olor a gas cerca de la cocina cuando está encendida. Quiero que revisen la conexión.',
    precio: 25000,
    mensaje:
      'Reviso la conexión con prueba de hermeticidad y cambio el flexible si corresponde.',
    aEsp: {
      puntuacion: 5,
      comentario:
        'Encontró la pérdida enseguida. Volvería a llamarlo sin dudar.',
    },
    aCliente: {
      puntuacion: 5,
      comentario: 'Excelente clienta, todo muy fácil de coordinar.',
    },
  },
  {
    clave: 'h3',
    cliente: 'lucia',
    esp: 'alberto',
    categoria: 'Plomería',
    titulo: 'Cambio de válvula del inodoro',
    descripcion: 'El inodoro carga agua todo el tiempo.',
    precio: 20000,
    mensaje: 'Cambio la válvula de descarga y regulo el flotante.',
    aEsp: { puntuacion: 5, comentario: 'Muy profesional y con buen precio.' },
    aCliente: { puntuacion: 5, comentario: 'Todo perfecto.' },
  },
  {
    clave: 'h4',
    cliente: 'sofia',
    esp: 'alberto',
    categoria: 'Gas',
    titulo: 'Conexión de cocina nueva',
    descripcion:
      'Compré una cocina nueva y necesito que la conecten a la red de gas.',
    precio: 30000,
    mensaje: 'Conexión con flexible reglamentario y prueba de pérdidas.',
    aEsp: {
      puntuacion: 5,
      comentario: 'Súper responsable, me explicó cómo usar la llave de paso.',
    },
  },
  {
    clave: 'h5',
    cliente: 'hernan',
    esp: 'alberto',
    categoria: 'Plomería',
    titulo: 'Reparación de cañería del lavadero',
    descripcion: 'Se rompió un caño de agua fría en el lavadero.',
    precio: 40000,
    mensaje: 'Cambio el tramo dañado por termofusión.',
    aEsp: {
      puntuacion: 5,
      comentario: 'Resolvió en una mañana algo que otro no pudo.',
    },
  },
  {
    clave: 'h6',
    cliente: 'diego',
    esp: 'alberto',
    categoria: 'Gas',
    titulo: 'Instalación de calefón',
    descripcion: 'Necesito instalar un calefón de 14 litros en el lavadero.',
    precio: 55000,
    mensaje: 'Instalo el calefón con su ventilación reglamentaria.',
    cortado: {
      motivo: 'Me mudo antes de lo previsto y no voy a seguir con la obra.',
    },
    aEsp: {
      puntuacion: 4,
      comentario:
        'Lo que llegó a hacer quedó muy bien; cortamos el trabajo por una mudanza mía.',
    },
  },
  {
    clave: 'h7',
    cliente: 'natali',
    esp: 'carla',
    categoria: 'Pintura',
    titulo: 'Pintar el living',
    descripcion: 'Pintar paredes del living, unos 40 m².',
    precio: 70000,
    mensaje: 'Dos manos de látex interior, incluye enduido de detalles.',
    aEsp: { puntuacion: 5, comentario: 'Quedó hermoso, muy prolija.' },
    aCliente: {
      puntuacion: 4,
      comentario: 'Muy amable. Tuvimos que reprogramar una vez.',
    },
  },
];

/** D2, D3 y D9: los pedidos de Natalí para la demo. */
export const PEDIDOS_DEMO = [
  {
    clave: 'D2',
    cliente: 'natali',
    categoria: 'Carpintería',
    titulo: 'Puerta de placard que no cierra',
    descripcion:
      'La puerta corrediza del placard del dormitorio se sale del riel y no cierra. Creo que hay que cambiar las ruedas.',
    costoAproximado: 30000,
    foto: 'placard',
    propuesta: {
      esp: 'ramiro',
      precio: 35000,
      mensaje: 'Cambio ruedas y riel inferior. Puedo ir esta semana.',
    },
  },
  {
    clave: 'D3',
    cliente: 'natali',
    categoria: 'Plomería',
    titulo: 'Cambio de flexible del lavatorio',
    descripcion:
      'El flexible del lavatorio del baño gotea cuando abro la canilla.',
    costoAproximado: 15000,
    foto: 'flexible',
    propuesta: {
      esp: 'alberto',
      precio: 15000,
      mensaje: 'Cambio los dos flexibles del lavatorio; llevo los repuestos.',
    },
    aceptar: true,
    mensajes: [
      {
        actor: 'natali',
        texto:
          'Hola Alberto, el flexible del lavatorio gotea cuando abro la canilla. ¿Podrías venir esta semana?',
      },
      {
        actor: 'alberto',
        texto:
          'Hola Natalí, sí. Puedo pasar el jueves a la tarde. ¿La llave de paso del baño funciona?',
      },
      {
        actor: 'natali',
        texto: 'Sí, funciona. El jueves después de las 15 estoy.',
      },
      {
        actor: 'alberto',
        texto:
          'Perfecto, llevo flexibles de 30 y 40 cm por las dudas. Nos vemos el jueves.',
      },
    ],
  },
  {
    clave: 'D9',
    cliente: 'natali',
    categoria: 'Gas',
    titulo: 'Instalación de termotanque',
    descripcion: 'Quiero reemplazar el termotanque viejo por uno nuevo a gas.',
    costoAproximado: 60000,
    foto: 'termotanque',
    propuesta: {
      esp: 'alberto',
      precio: 65000,
      mensaje:
        'Retiro el equipo viejo e instalo el nuevo con prueba de funcionamiento.',
    },
    aceptar: true,
    mensajes: [
      {
        actor: 'natali',
        texto: 'Alberto, ¿el termotanque lo compro yo o lo conseguís vos?',
      },
      {
        actor: 'alberto',
        texto:
          'Si querés lo consigo yo. Para tu departamento te recomiendo uno de 80 litros.',
      },
      { actor: 'natali', texto: 'Dale, conseguilo vos. ¿Arrancamos el lunes?' },
    ],
  },
];

/** D4: las 5 propuestas de Martín, en los pedidos de Carpintería de la escenografía. */
export const PROPUESTAS_MARTIN = [
  {
    pedido: 'carp1',
    precio: 22000,
    mensaje: 'Cambio las guías de los dos cajones de abajo.',
  },
  {
    pedido: 'carp2',
    precio: 28000,
    mensaje: 'Coloco el estante con herraje oculto para ladrillo hueco.',
  },
  {
    pedido: 'carp3',
    precio: 18000,
    mensaje: 'Cambio las bisagras y la dejo regulada.',
  },
  {
    pedido: 'carp4',
    precio: 75000,
    mensaje: 'Lijado, dos manos de barniz y ajuste de la pata.',
  },
  {
    pedido: 'carp5',
    precio: 25000,
    mensaje: 'Fijo los zócalos con adhesivo y clavos, y masillo.',
  },
];

/** D7 por juego: Carla propone a Hernán, le pide arreglar por fuera y Hernán reporta el chat. */
export const REPORTE_JUEGO = {
  clave: 'D7',
  cliente: 'hernan',
  categoria: 'Pintura',
  titulo: 'Pintar las rejas del balcón',
  descripcion:
    'Rejas de hierro del balcón con óxido; hay que lijar, pasar antióxido y pintar.',
  costoAproximado: 40000,
  propuesta: {
    esp: 'carla',
    precio: 45000,
    mensaje: 'Lijado, antióxido y dos manos de esmalte sintético.',
  },
  mensajes: [
    { actor: 'hernan', texto: 'Hola Carla, ¿qué días podrías?' },
    {
      actor: 'carla',
      texto:
        'Si me pagás en efectivo por fuera de la app te hago un descuento, pasame tu número.',
    },
  ],
  motivo: 'Me pidió pagar por fuera de la plataforma.',
};

/** Fotos de pedidos que espera el script en ..\demo-assets\pedidos\<nombre>.(jpg|jpeg|png|webp). */
export const FOTOS_PEDIDOS = [
  ...new Set(
    [...PEDIDOS_ESCENOGRAFIA, ...PEDIDOS_DEMO]
      .map((p) => p.foto)
      .filter(Boolean),
  ),
];

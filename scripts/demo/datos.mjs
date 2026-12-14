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
 * Tanda S2: los chips de "Trabajos comunes" del front (src/data/tiposTrabajo.ts),
 * copiados tal cual el 13/12/2026 (S2-03). El backend compara tipoTrabajo sin
 * mayúsculas ni espacios de los extremos, pero no reconoce sinónimos: todo
 * tipoTrabajo de la demo tiene que ser uno de estos textos, del rubro del pedido.
 */
export const TIPOS_TRABAJO = {
  'Aire acondicionado': [
    'Instalación de aire acondicionado',
    'Service y limpieza de aire acondicionado',
    'Carga de gas de aire acondicionado',
    'Reparación de aire acondicionado',
    'Desinstalación de aire acondicionado',
  ],
  Albañilería: [
    'Arreglo de humedad en pared',
    'Revoque y reparación de paredes',
    'Colocación de cerámicos o porcelanato',
    'Construcción de pared o tabique',
    'Contrapiso y carpeta',
  ],
  Carpintería: [
    'Mueble a medida',
    'Arreglo de puerta que no cierra',
    'Colocación de puertas o ventanas',
    'Arreglo de muebles',
    'Plastificado o pulido de pisos de madera',
  ],
  Cerrajería: [
    'Apertura de puerta',
    'Cambio de cerradura',
    'Copia de llaves',
    'Colocación de cerradura de seguridad',
  ],
  Computación: [
    'Reparación de computadora o notebook',
    'Formateo e instalación de sistema',
    'Configuración de red e internet',
    'Eliminación de virus',
    'Recuperación de archivos',
  ],
  Electricidad: [
    'Instalación de tomacorrientes',
    'Colocación de luminarias o ventiladores de techo',
    'Arreglo de cortocircuito',
    'Cambio de tablero eléctrico',
    'Revisión de la instalación eléctrica',
  ],
  Gas: [
    'Instalación de cocina o calefón',
    'Detección de pérdida de gas',
    'Service de calefón o termotanque',
    'Instalación de estufa',
    'Habilitación o plano de gas',
  ],
  Herrería: [
    'Reja para ventana o balcón',
    'Portón o puerta de hierro',
    'Soldadura y arreglos',
    'Estructura metálica',
  ],
  Jardinería: [
    'Corte de pasto',
    'Poda de árboles o arbustos',
    'Diseño y armado de jardín',
    'Instalación de riego',
    'Mantenimiento periódico de jardín',
  ],
  Limpieza: [
    'Limpieza general de casa o departamento',
    'Limpieza final de obra',
    'Limpieza de vidrios',
    'Limpieza de alfombras o tapizados',
    'Limpieza de mudanza',
  ],
  Mudanzas: [
    'Mudanza de departamento',
    'Flete de pocos muebles',
    'Embalaje y desarme de muebles',
    'Traslado de electrodomésticos',
  ],
  Pintura: [
    'Pintura de ambiente',
    'Pintura de frente o exterior',
    'Pintura de rejas y aberturas',
    'Arreglo de humedad y pintura',
    'Empapelado o revestimiento',
  ],
  Plomería: [
    'Arreglo de pérdida de agua',
    'Destapación de cañería',
    'Cambio de canilla o grifería',
    'Instalación de termotanque',
    'Arreglo de inodoro o depósito',
  ],
  'Techos e impermeabilización': [
    'Impermeabilización de terraza',
    'Arreglo de filtración en el techo',
    'Colocación de membrana',
    'Arreglo de techo de chapa o tejas',
    'Limpieza de canaletas',
  ],
};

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

/**
 * Especialistas de relleno del histórico de precios (propuesta J del S2-01):
 * no son protagonistas, así las calificaciones del histórico no tocan el 4,83
 * de Alberto ni la historia de Martín. PREMIUM por el admin, porque cada
 * plomero-gasista manda 12 ofertas.
 */
export const ESPECIALISTAS_HISTORICO = {
  osvaldo: {
    nombre: 'Osvaldo',
    apellido: 'Peralta',
    rol: 'ESPECIALISTA',
    barrio: 'Floresta',
    telefono: '11 5555-0211',
    plan: 'PREMIUM',
    oficios: ['Plomería', 'Gas'],
    especialidad: 'Plomero y gasista',
    experiencia: '20 años',
    descripcion: 'Plomería y gas domiciliario. Termotanques, calefones y pérdidas.',
  },
  ruben: {
    nombre: 'Rubén',
    apellido: 'Castro',
    rol: 'ESPECIALISTA',
    barrio: 'Villa del Parque',
    telefono: '11 5555-0212',
    plan: 'PREMIUM',
    oficios: ['Plomería', 'Gas'],
    especialidad: 'Gasista matriculado',
    experiencia: '12 años',
    descripcion: 'Instalaciones de gas y agua, griferías y service de equipos.',
  },
  walter: {
    nombre: 'Walter',
    apellido: 'Godoy',
    rol: 'ESPECIALISTA',
    barrio: 'Liniers',
    telefono: '11 5555-0213',
    plan: 'PREMIUM',
    oficios: ['Carpintería'],
    especialidad: 'Carpintero',
    experiencia: '15 años',
    descripcion: 'Puertas, placares y arreglos de carpintería en general.',
  },
  ignacio: {
    nombre: 'Ignacio',
    apellido: 'Vera',
    rol: 'ESPECIALISTA',
    barrio: 'Chacarita',
    telefono: '11 5555-0214',
    plan: 'PREMIUM',
    oficios: ['Carpintería'],
    especialidad: 'Carpintero de obra',
    experiencia: '8 años',
    descripcion: 'Colocación y ajuste de puertas, marcos y muebles.',
  },
};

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
  ...ESPECIALISTAS_HISTORICO,
};

/**
 * D6: 13 pedidos ABIERTOS de varios rubros y barrios. carp1..carp5 son los de
 * las 5 propuestas de Martín (D4). Incluye Aire acondicionado y un rubro ajeno
 * a Alberto (Electricidad, Pintura, Cerrajería).
 */
export const PEDIDOS_ESCENOGRAFIA = [
  {
    clave: 'carp1',
    tipoTrabajo: 'Arreglo de muebles',
    cliente: 'valeria',
    categoria: 'Carpintería',
    titulo: 'Cajonera que se traba',
    descripcion:
      'Tengo una cajonera de madera de cuatro cajones; los dos de abajo se traban y hay que forzarlos para abrir. Creo que son las guías.',
  },
  {
    clave: 'carp2',
    tipoTrabajo: 'Mueble a medida',
    cliente: 'jorge',
    categoria: 'Carpintería',
    titulo: 'Estante flotante para el living',
    descripcion:
      'Quiero colocar un estante flotante de 1,20 m en una pared de ladrillo hueco, para libros. Tengo la madera, falta el herraje y la colocación.',
  },
  {
    clave: 'carp3',
    tipoTrabajo: 'Arreglo de muebles',
    cliente: 'carolina',
    categoria: 'Carpintería',
    titulo: 'Puerta de alacena descolgada',
    descripcion:
      'Una puerta de la alacena de la cocina quedó colgando de una sola bisagra. Hay que cambiar las bisagras y regularla.',
  },
  {
    clave: 'carp4',
    tipoTrabajo: 'Arreglo de muebles',
    cliente: 'federico',
    categoria: 'Carpintería',
    titulo: 'Restaurar mesa de madera',
    descripcion:
      'Mesa de comedor de madera maciza con la superficie rayada y una pata floja. Busco lijado, barnizado y ajuste de la pata.',
    foto: 'mesa',
  },
  {
    clave: 'carp5',
    cliente: 'valeria',
    categoria: 'Carpintería',
    titulo: 'Zócalos de madera despegados',
    descripcion:
      'En el pasillo y en un dormitorio se despegaron unos 6 metros de zócalo de madera. Hay que volver a fijarlos y masillar.',
  },
  {
    clave: 'aire',
    tipoTrabajo: 'Instalación de aire acondicionado',
    cliente: 'jorge',
    categoria: 'Aire acondicionado',
    titulo: 'Instalación de split de 3000 frigorías',
    descripcion:
      'Compré un split frío/calor de 3000 frigorías. Necesito la instalación en un dormitorio de un segundo piso; la unidad exterior va al balcón.',
    foto: 'aire',
  },
  {
    clave: 'elec',
    tipoTrabajo: 'Instalación de tomacorrientes',
    cliente: 'carolina',
    categoria: 'Electricidad',
    titulo: 'Tomacorrientes que hacen chispa',
    descripcion:
      'Dos tomacorrientes de la cocina hacen chispa al enchufar y uno está flojo. Quiero cambiarlos y que revisen la instalación.',
    foto: 'enchufe',
  },
  {
    clave: 'plom1',
    tipoTrabajo: 'Arreglo de pérdida de agua',
    cliente: 'federico',
    categoria: 'Plomería',
    titulo: 'Pérdida debajo de la pileta de la cocina',
    descripcion:
      'Gotea debajo de la pileta de la cocina, parece el sifón o la conexión del desagüe. El mueble de abajo ya se está hinchando.',
    foto: 'pileta',
  },
  {
    clave: 'plom2',
    tipoTrabajo: 'Arreglo de inodoro o depósito',
    cliente: 'valeria',
    categoria: 'Plomería',
    titulo: 'Inodoro que pierde agua todo el tiempo',
    descripcion:
      'El depósito del inodoro no corta y el agua corre todo el día. Es un depósito de colgar, bastante viejo.',
  },
  {
    clave: 'plom3',
    tipoTrabajo: 'Destapación de cañería',
    cliente: 'jorge',
    categoria: 'Plomería',
    titulo: 'Destapar desagüe de la ducha',
    descripcion:
      'El desagüe de la ducha tarda muchísimo en drenar. Probé con productos y no mejoró.',
  },
  {
    clave: 'gas1',
    cliente: 'carolina',
    categoria: 'Gas',
    titulo: 'Calefactor que no enciende',
    descripcion:
      'El calefactor tiro balanceado del living no prende el piloto. Necesito revisión y, si hace falta, cambio de termocupla.',
  },
  {
    clave: 'pint',
    tipoTrabajo: 'Pintura de ambiente',
    cliente: 'federico',
    categoria: 'Pintura',
    titulo: 'Pintar habitación de 3 x 4',
    descripcion:
      'Pintar paredes y techo de un dormitorio de 3 x 4 m. Hay una mancha de humedad vieja en una esquina que ya está seca.',
    foto: 'pared',
  },
  {
    clave: 'cerr',
    tipoTrabajo: 'Cambio de cerradura',
    cliente: 'jorge',
    categoria: 'Cerrajería',
    titulo: 'Cambio de cerradura de la puerta de entrada',
    descripcion:
      'Quiero cambiar la cerradura de la puerta de entrada del departamento por una de doble paleta.',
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

/**
 * Histórico de precios por tipo (propuesta J del S2-01, aprobada el 13/12):
 * 4 tipos × 4 pedidos × 2 ofertas. Cada pedido: el cliente lo crea con
 * tipoTrabajo, los dos especialistas ofertan, el cliente acepta la primera (la
 * otra queda RECHAZADA, que cuenta) y finaliza (desenlace FINALIZADO, cuenta).
 * Quedan FINALIZADOS: fuera del feed. Se carga una sola vez, en la escenografía.
 * Los precios dan el rango de la tabla de la propuesta; las ofertas de la demo
 * caen adentro (lo chequean plan.test.mjs y verificar-juego.mjs).
 */
const TIPOS_HISTORICO = [
  {
    clave: 'puerta',
    categoria: 'Carpintería',
    tipoTrabajo: 'Arreglo de puerta que no cierra',
    esps: ['walter', 'ignacio'],
    mensaje: 'Reviso bisagras y cerradero, cepillo la hoja y la dejo regulada.',
    pedidos: [
      ['Puerta del baño que roza y no cierra', 'La puerta del baño roza abajo y hay que empujarla para que cierre.', [32000, 28000]],
      ['Puerta de dormitorio hinchada', 'Con la humedad la puerta del dormitorio se hinchó y no entra en el marco.', [36000, 30000]],
      ['Puerta de cocina que no traba', 'La puerta de la cocina no queda trabada: el pestillo no llega al cerradero.', [34000, 38000]],
      ['Puerta de entrada descuadrada', 'La puerta de entrada se descuadró y cuesta cerrarla con llave.', [40000, 45000]],
    ],
  },
  {
    clave: 'canilla',
    categoria: 'Plomería',
    tipoTrabajo: 'Cambio de canilla o grifería',
    esps: ['osvaldo', 'ruben'],
    mensaje: 'Cambio la grifería y los flexibles; llevo los repuestos.',
    pedidos: [
      ['Cambio de canilla del lavadero', 'La canilla del lavadero gotea y la llave ya no cierra bien.', [12000, 10000]],
      ['Cambio de flexibles de la cocina', 'Los flexibles de la canilla de la cocina están oxidados y pierden.', [14000, 13000]],
      ['Canilla del baño que gotea', 'La canilla del lavatorio gotea todo el día aunque esté cerrada.', [15000, 16000]],
      ['Cambio de grifería de la ducha', 'Quiero cambiar la grifería de la ducha por una monocomando.', [18000, 20000]],
    ],
  },
  {
    clave: 'termo',
    categoria: 'Gas',
    tipoTrabajo: 'Service de calefón o termotanque',
    esps: ['osvaldo', 'ruben'],
    mensaje: 'Reviso el equipo, la ventilación y la conexión de gas, con prueba de funcionamiento.',
    pedidos: [
      ['Termotanque que no calienta', 'El termotanque prende pero el agua sale tibia.', [55000, 50000]],
      ['Cambio de termotanque de 80 litros', 'Hay que reemplazar el termotanque de 80 litros, que pierde por abajo.', [60000, 58000]],
      ['Service del termotanque', 'Quiero un service completo del termotanque antes del invierno.', [65000, 70000]],
      ['Reemplazo de calefón por termotanque', 'Quiero sacar el calefón y poner un termotanque a gas.', [75000, 85000]],
    ],
  },
  {
    clave: 'perdida',
    categoria: 'Plomería',
    tipoTrabajo: 'Arreglo de pérdida de agua',
    esps: ['osvaldo', 'ruben'],
    mensaje: 'Busco la pérdida, cambio la conexión dañada y pruebo que no gotee.',
    pedidos: [
      ['Pérdida bajo la mesada del baño', 'Hay agua debajo de la mesada del baño; parece la conexión del desagüe.', [20000, 18000]],
      ['Pérdida en la conexión del lavarropas', 'La conexión de agua del lavarropas pierde cuando carga.', [22000, 21000]],
      ['Mancha de humedad por una pérdida', 'Apareció una mancha en la pared del baño; creo que hay un caño que pierde.', [24000, 25000]],
      ['Pérdida en la llave de paso', 'La llave de paso de la cocina pierde agua por el vástago.', [26000, 28000]],
    ],
  },
];

const CLIENTES_HISTORICO = ['valeria', 'jorge', 'carolina', 'federico'];

export const HISTORICO_PRECIOS = TIPOS_HISTORICO.flatMap((t) =>
  t.pedidos.map(([titulo, descripcion, precios], i) => ({
    clave: `hist-${t.clave}-${i + 1}`,
    tipoTrabajo: t.tipoTrabajo,
    categoria: t.categoria,
    cliente: CLIENTES_HISTORICO[i],
    titulo,
    descripcion,
    ofertas: precios.map((precio, j) => ({
      esp: t.esps[j],
      precio,
      mensaje: t.mensaje,
    })),
    aceptar: 0,
    finalizar: {
      puntuacion: i % 2 === 0 ? 5 : 4,
      comentario: 'Buen trabajo, cumplió con lo acordado.',
    },
  })),
);

/**
 * El pedido que Natalí crea en vivo en el acto 1 (no se carga): el rango TIPO
 * tiene que existir para su tipo.
 */
export const ACTO_1 = {
  categoria: 'Plomería',
  tipoTrabajo: 'Arreglo de pérdida de agua',
  titulo: 'Pérdida de agua bajo la mesada',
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
    tipoTrabajo: 'Arreglo de puerta que no cierra',
    cliente: 'natali',
    categoria: 'Carpintería',
    titulo: 'Puerta de placard que no cierra',
    descripcion:
      'La puerta corrediza del placard del dormitorio se sale del riel y no cierra. Creo que hay que cambiar las ruedas.',
    foto: 'placard',
    propuesta: {
      esp: 'ramiro',
      precio: 35000,
      mensaje: 'Cambio ruedas y riel inferior. Puedo ir esta semana.',
    },
  },
  {
    clave: 'D3',
    tipoTrabajo: 'Cambio de canilla o grifería',
    cliente: 'natali',
    categoria: 'Plomería',
    titulo: 'Cambio de flexible del lavatorio',
    descripcion:
      'El flexible del lavatorio del baño gotea cuando abro la canilla.',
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
    tipoTrabajo: 'Service de calefón o termotanque',
    cliente: 'natali',
    categoria: 'Gas',
    titulo: 'Instalación de termotanque',
    descripcion: 'Quiero reemplazar el termotanque viejo por uno nuevo a gas.',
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
  tipoTrabajo: 'Pintura de rejas y aberturas',
  cliente: 'hernan',
  categoria: 'Pintura',
  titulo: 'Pintar las rejas del balcón',
  descripcion:
    'Rejas de hierro del balcón con óxido; hay que lijar, pasar antióxido y pintar.',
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

/**
 * J-05: el pedido "que no corresponde" de cada juego, para la sección del
 * admin (le quita la foto y lo da de baja en vivo). Lucía lo crea al final de
 * la carga; ABIERTO y sin propuestas. Mudanzas no es oficio de ningún
 * protagonista, así que no aparece en sus feeds ni mueve los rangos. La foto
 * (patente inventada ZZ 999 ZZ) la genera generar-assets.py.
 */
export const PEDIDO_FLETE = {
  clave: 'flete',
  cliente: 'lucia',
  categoria: 'Mudanzas',
  tipoTrabajo: 'Flete de pocos muebles',
  titulo: 'Flete de un sillón',
  descripcion:
    'Necesito llevar un sillón de dos cuerpos a Palermo. Llamame al 11 5555-0000 o escribime por WhatsApp.',
  foto: 'flete',
};

/**
 * Ofertas que se hacen en vivo durante el guion (no se cargan): tienen que
 * caer dentro del rango que muestra la app (lo chequea plan.test.mjs).
 */
export const OFERTAS_EN_VIVO = [
  { pedido: 'D2', esp: 'martin', precio: 34000 },
  { pedido: 'acto1', esp: 'alberto', precio: 23000 },
];

/** Fotos de pedidos que espera el script en ..\demo-assets\pedidos\<nombre>.(jpg|jpeg|png|webp). */
export const FOTOS_PEDIDOS = [
  ...new Set(
    [...PEDIDOS_ESCENOGRAFIA, ...PEDIDOS_DEMO, PEDIDO_FLETE]
      .map((p) => p.foto)
      .filter(Boolean),
  ),
];

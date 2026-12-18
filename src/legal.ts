// Textos legales. Español (versión que vale) e inglés (para el resto de idiomas).
// Cambia OWNER cuando tengas el nombre o la empresa del titular (y su NIF/CIF si quieres mostrarlo).
export const LEGAL_OWNER = "";
export const LEGAL_EMAIL = "payple9105@gmail.com";
export const LEGAL_UPDATED = "2026-12-18";

export type LegalKind = "terms" | "privacy" | "cookies";
type Doc = { title: string; intro: string; sections: [string, string[]][] };

const owner = (es: boolean) =>
  LEGAL_OWNER ? `${LEGAL_OWNER} (${LEGAL_EMAIL})` : es ? `el equipo de SOMBER AI STUDIO (${LEGAL_EMAIL})` : `the SOMBER AI STUDIO team (${LEGAL_EMAIL})`;

const ES: Record<LegalKind, Doc> = {
  terms: {
    title: "Términos de uso",
    intro: `Al crear una cuenta o usar SOMBER AI STUDIO aceptas estas condiciones. El servicio lo presta ${owner(true)}.`,
    sections: [
      ["1. Qué es", [
        "SOMBER AI STUDIO es una aplicación para crear vídeos, imágenes, voces, música e historias con inteligencia artificial, editarlos y compartir plantillas con otros usuarios.",
        "El servicio está en fase beta: puede cambiar, tener fallos o interrupciones.",
      ]],
      ["2. Tu cuenta", [
        "Debes tener al menos 16 años. Si eres menor de edad, necesitas permiso de tu padre, madre o tutor.",
        "Eres responsable de tu contraseña y de lo que se haga con tu cuenta. Avísanos si crees que alguien ha entrado sin permiso.",
      ]],
      ["3. Créditos, planes y pagos", [
        "Cada generación con IA gasta créditos. Si una generación falla por un error nuestro o del proveedor, el crédito se devuelve automáticamente.",
        "Los planes de pago son suscripciones mensuales que se renuevan solas. Cada mes que pagas se suman a tu cuenta los créditos del plan. Los pagos los gestiona Stripe; nosotros no vemos los datos de tu tarjeta.",
        "Puedes cancelar cuando quieras desde Cuenta → Gestionar suscripción. Seguirás con tus créditos y no se te cobrará el mes siguiente.",
        "Al contratar pides que el servicio empiece en el momento, por lo que, una vez usados los créditos, se pierde el derecho de desistimiento de 14 días sobre ellos. Si no has usado ningún crédito del pago, puedes pedir la devolución en esos 14 días escribiendo a soporte.",
        "Los créditos no tienen valor en dinero, no se pueden vender ni pasar a otra cuenta.",
      ]],
      ["4. Normas de contenido", [
        "Está prohibido crear, subir o compartir:",
        "• Cualquier contenido sexual con menores o que sexualice a menores.",
        "• Contenido sexual o íntimo de una persona real, o «deepfakes» de personas reales, sin su permiso expreso.",
        "• Imágenes, vídeos o voces de personas reales (incluidos famosos y políticos) usados para engañar, suplantar, difamar o acosar.",
        "• Contenido que incite al odio, la violencia o el terrorismo, o que muestre violencia real.",
        "• Material que infrinja derechos de autor, marcas o la imagen de terceros.",
        "• Estafas, spam o contenido que viole la ley.",
        "Solo puedes usar fotos de personas reales si son tuyas o tienes su permiso. No subas fotos de menores que no estén a tu cargo.",
      ]],
      ["5. Lo que creas", [
        "Lo que creas es tuyo, en la medida en que la ley lo permita, y eres responsable de cómo lo usas.",
        "Si publicas una plantilla o una participación en la Comunidad o en un reto, nos das permiso para mostrarla en la app y permites que otros usuarios la usen para crear sus propias obras.",
        "Cuando publiques fuera de la app contenido realista hecho con IA, sobre todo si muestra a personas reales, indica que está generado con IA.",
      ]],
      ["6. Inteligencia artificial", [
        "Los resultados de la IA pueden ser inexactos, parecidos a otras obras o inesperados. Revísalos antes de usarlos.",
        "Para generar usamos proveedores externos (por ejemplo fal.ai y Anthropic), que reciben tus instrucciones y archivos solo para producir el resultado.",
      ]],
      ["7. Moderación", [
        "Podemos ocultar contenido de la Comunidad y suspender o cerrar cuentas que incumplan estas normas, sin devolver los créditos usados para ese contenido.",
        `Para avisar de contenido que incumpla las normas, escribe a ${LEGAL_EMAIL}.`,
      ]],
      ["8. Responsabilidad", [
        "Ofrecemos el servicio «tal cual». Hacemos lo posible para que funcione bien, pero no garantizamos que esté siempre disponible ni libre de errores.",
        "No somos responsables del uso que hagas del contenido generado. Nada de esto limita los derechos que te da la ley como consumidor.",
      ]],
      ["9. Cambios y ley aplicable", [
        "Si cambiamos estas condiciones te avisaremos en la app. Si no estás de acuerdo, puedes dejar de usarla y borrar tu cuenta.",
        "Se aplica la ley española. Si eres consumidor, puedes acudir a los tribunales de tu domicilio.",
      ]],
    ],
  },
  privacy: {
    title: "Política de privacidad",
    intro: `Responsable del tratamiento: ${owner(true)}. Aquí te explicamos qué datos usamos y por qué, según el Reglamento General de Protección de Datos (RGPD) y la ley española.`,
    sections: [
      ["1. Qué datos guardamos", [
        "• Cuenta: tu correo, tu contraseña (cifrada, no la vemos), tu nombre visible, tu plan y tus créditos.",
        "• Tus creaciones: las instrucciones que escribes, las imágenes, vídeos, voces, música e historias generadas, las fotos de personajes que subes, tus plantillas y participaciones en retos.",
        "• Audio de tus vídeos cuando usas «Subtítulos automáticos» (solo para transcribirlo).",
        "• Pagos: el plan, la fecha y el importe. Los datos de la tarjeta los guarda Stripe, no nosotros.",
        "• Datos técnicos mínimos para seguridad (por ejemplo la IP, para limitar abusos).",
      ]],
      ["2. Para qué y con qué base legal", [
        "• Darte el servicio que pides: crear, guardar y mostrar tus creaciones, gestionar créditos y pagos (ejecución del contrato).",
        "• Seguridad y prevención de abusos (interés legítimo).",
        "• Facturación y obligaciones fiscales (obligación legal).",
        "No vendemos tus datos ni los usamos para publicidad. No usamos tus creaciones para entrenar modelos de IA.",
      ]],
      ["3. Con quién los compartimos", [
        "Solo con los proveedores necesarios para que la app funcione, que actúan por encargo nuestro:",
        "• Supabase (base de datos, cuentas y archivos; servidores en la UE, París).",
        "• Render (servidor de la aplicación).",
        "• fal.ai (generación de vídeo, imagen, voz, música y subtítulos; EE. UU.).",
        "• Anthropic (asistente y guiones; EE. UU.).",
        "• Stripe (pagos).",
        "• GitHub Pages (alojamiento de la web).",
        "Cuando los datos salen de la UE se protegen con las cláusulas contractuales tipo de la Comisión Europea o mecanismos equivalentes.",
        "Lo que publicas en la Comunidad lo pueden ver los demás usuarios.",
      ]],
      ["4. Cuánto tiempo", [
        "Mientras tengas la cuenta. Si la borras, eliminamos tu perfil, tus creaciones y tus archivos. Los datos de pagos se conservan el tiempo que exige la ley fiscal.",
      ]],
      ["5. Tus derechos", [
        "Puedes acceder a tus datos, corregirlos, borrarlos, oponerte o limitar su uso y pedir una copia (portabilidad).",
        "Puedes borrar tu cuenta y todo su contenido tú mismo en Cuenta → Borrar mi cuenta.",
        `Para cualquier otra petición escribe a ${LEGAL_EMAIL}. Si crees que no hemos tratado bien tus datos, puedes reclamar ante la Agencia Española de Protección de Datos (www.aepd.es).`,
      ]],
      ["6. Menores", [
        "La app no está dirigida a menores de 16 años. Si sabemos que un menor de esa edad ha creado una cuenta sin permiso, la borraremos.",
      ]],
    ],
  },
  cookies: {
    title: "Cookies y almacenamiento",
    intro: "No usamos cookies de publicidad ni de análisis.",
    sections: [
      ["Qué guardamos en tu navegador", [
        "Solo lo necesario para que la app funcione: tu sesión iniciada, el idioma elegido, el proyecto abierto en el editor y si ya has visto este aviso. Se guarda en el almacenamiento local del navegador.",
        "Como es imprescindible para el servicio, no necesita tu consentimiento, pero puedes borrarlo cuando quieras desde los ajustes de tu navegador (se cerrará tu sesión).",
      ]],
      ["Terceros", [
        "Al pagar se abre la página de Stripe, que usa sus propias cookies para procesar el pago y evitar fraudes. Consulta la política de privacidad de Stripe.",
      ]],
    ],
  },
};

const EN: Record<LegalKind, Doc> = {
  terms: {
    title: "Terms of use",
    intro: `By creating an account or using SOMBER AI STUDIO you accept these terms. The service is provided by ${owner(false)}. The Spanish version prevails.`,
    sections: [
      ["1. What it is", [
        "SOMBER AI STUDIO is an app to create videos, images, voices, music and stories with AI, edit them and share templates with other users.",
        "The service is in beta: it may change, have bugs or interruptions.",
      ]],
      ["2. Your account", [
        "You must be at least 16. If you are a minor, you need permission from a parent or guardian.",
        "You are responsible for your password and for what is done with your account.",
      ]],
      ["3. Credits, plans and payments", [
        "Each AI generation uses credits. If a generation fails because of us or our provider, the credit is returned automatically.",
        "Paid plans are monthly subscriptions that renew automatically. Each month you pay, the plan's credits are added to your account. Payments are handled by Stripe; we never see your card details.",
        "You can cancel at any time from Account → Manage subscription. You keep your credits and will not be charged the next month.",
        "By subscribing you ask for the service to start immediately, so once credits are used you lose the 14-day right of withdrawal for them. If you have not used any credits from a payment, you can ask for a refund within 14 days by writing to support.",
        "Credits have no cash value and cannot be sold or transferred.",
      ]],
      ["4. Content rules", [
        "You may not create, upload or share:",
        "• Any sexual content involving or sexualising minors.",
        "• Sexual or intimate content of a real person, or deepfakes of real people, without their explicit consent.",
        "• Images, videos or voices of real people (including celebrities and politicians) used to deceive, impersonate, defame or harass.",
        "• Content inciting hatred, violence or terrorism, or showing real violence.",
        "• Material infringing copyright, trademarks or other people's image rights.",
        "• Scams, spam or illegal content.",
        "Only use photos of real people if they are of you or you have their permission. Do not upload photos of minors who are not in your care.",
      ]],
      ["5. What you create", [
        "What you create is yours, as far as the law allows, and you are responsible for how you use it.",
        "If you publish a template or challenge entry in the Community, you let us show it in the app and let other users use it to create their own works.",
        "When you publish realistic AI content outside the app, especially showing real people, say that it is AI-generated.",
      ]],
      ["6. Artificial intelligence", [
        "AI results may be inaccurate, similar to other works or unexpected. Review them before using them.",
        "We use external providers (such as fal.ai and Anthropic) that receive your instructions and files only to produce the result.",
      ]],
      ["7. Moderation", [
        "We may hide Community content and suspend or close accounts that break these rules, without returning credits used for that content.",
        `To report content, write to ${LEGAL_EMAIL}.`,
      ]],
      ["8. Liability", [
        "We provide the service \"as is\". We do our best, but we do not guarantee it will always be available or error-free.",
        "We are not responsible for how you use generated content. Nothing here limits your statutory consumer rights.",
      ]],
      ["9. Changes and governing law", [
        "If we change these terms we will tell you in the app. If you disagree, you can stop using it and delete your account.",
        "Spanish law applies. Consumers may go to the courts where they live.",
      ]],
    ],
  },
  privacy: {
    title: "Privacy policy",
    intro: `Data controller: ${owner(false)}. This explains what data we use and why, under the GDPR. The Spanish version prevails.`,
    sections: [
      ["1. What we store", [
        "• Account: your email, your password (encrypted, we cannot see it), display name, plan and credits.",
        "• Your creations: prompts, generated images, videos, voices, music and stories, character photos you upload, your templates and challenge entries.",
        "• Audio from your videos when you use Auto captions (only to transcribe it).",
        "• Payments: plan, date and amount. Card details are stored by Stripe, not by us.",
        "• Minimal technical data for security (such as IP address, to limit abuse).",
      ]],
      ["2. Why and legal basis", [
        "• To provide the service you ask for (performance of contract).",
        "• Security and abuse prevention (legitimate interest).",
        "• Invoicing and tax obligations (legal obligation).",
        "We do not sell your data, use it for advertising or use your creations to train AI models.",
      ]],
      ["3. Who we share it with", [
        "Only the providers needed to run the app, acting on our behalf: Supabase (database, accounts and files; EU servers, Paris), Render (app server), fal.ai (generation; USA), Anthropic (assistant and scripts; USA), Stripe (payments) and GitHub Pages (website hosting).",
        "Transfers outside the EU are protected by the European Commission's standard contractual clauses or equivalent safeguards.",
        "What you publish in the Community can be seen by other users.",
      ]],
      ["4. How long", [
        "While you keep your account. If you delete it, we erase your profile, creations and files. Payment records are kept as long as tax law requires.",
      ]],
      ["5. Your rights", [
        "You can access, correct, erase, object to or restrict the use of your data and ask for a copy (portability).",
        "You can delete your account and all its content yourself in Account → Delete my account.",
        `For anything else write to ${LEGAL_EMAIL}. You can also complain to the Spanish Data Protection Agency (www.aepd.es) or your local authority.`,
      ]],
      ["6. Minors", [
        "The app is not intended for children under 16. If we learn that one has created an account without permission, we will delete it.",
      ]],
    ],
  },
  cookies: {
    title: "Cookies and storage",
    intro: "We do not use advertising or analytics cookies.",
    sections: [
      ["What we store in your browser", [
        "Only what the app needs to work: your session, your chosen language, the project open in the editor and whether you have seen this notice. It is kept in the browser's local storage.",
        "As it is essential for the service it does not need your consent, but you can delete it at any time in your browser settings (you will be logged out).",
      ]],
      ["Third parties", [
        "When you pay, Stripe's page opens and uses its own cookies to process the payment and prevent fraud. See Stripe's privacy policy.",
      ]],
    ],
  },
};

export function legalDoc(kind: LegalKind, lang: string): Doc {
  return (lang === "es" ? ES : EN)[kind];
}

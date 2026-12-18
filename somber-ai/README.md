# SOMBER AI

Núcleo de SOMBER AI STUDIO. Está separado de la página web.

No entrena un modelo de vídeo desde cero. En esta etapa lee una instrucción y deja una orden estructurada. La generación visual se conectará cuando haya GPU y un modelo abierto, por ejemplo CogVideoX.

## Qué hace ahora

1. El procesador de texto distingue texto a vídeo, imagen a vídeo, vídeo a vídeo, imagen, anime, audio y edición.
2. El núcleo arma el recorrido: texto, imagen o vídeo, y resultado.
3. Comprueba si este equipo puede generar. Si no hay GPU, no inventa un archivo.

## Probarlo

```bash
cd somber-ai
python3 -m somber_ai "un personaje camina por la azotea, anime, vertical, 8 segundos"
python3 -m unittest discover -s tests -v
```

La respuesta trae `resultado: null` hasta que exista un entorno compatible. Eso es intencional.

## Pagos (Stripe)

Variables en Render:

- `STRIPE_SECRET_KEY`: clave secreta de Stripe (`sk_live_…` o `sk_test_…` para pruebas).
- `STRIPE_WEBHOOK_SECRET`: secreto del webhook (`whsec_…`).
- `STRIPE_CURRENCY` (opcional, por defecto `usd`).
- `APP_URL` (opcional): a dónde vuelve el usuario después de pagar.

En Stripe, crea un webhook a `https://somber-ai-studio-api.onrender.com/billing/webhook` con los eventos
`checkout.session.completed`, `invoice.paid` y `customer.subscription.deleted`.
Activa también el portal de clientes (Settings → Billing → Customer portal) para que los usuarios puedan cancelar.

Planes (en `server.py`, `PLANS`): Basico 4,99 → 100 créditos/mes, Pro 9,99 → 500, Ultra 19,99 → 1000.
Las funciones de base de datos están en `supabase/006_billing.sql`.

`DELETE /account` borra la cuenta del usuario, sus archivos y cancela su suscripción (RGPD).

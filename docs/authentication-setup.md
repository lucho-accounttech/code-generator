# Configuración de Autenticación para Jules API

Según la [documentación oficial de Jules API](https://jules.google/docs/api/reference/authentication), la autenticación se realiza mediante **API keys** usando el header `x-goog-api-key`.

## Obtener tu API Key

1. Ve a [jules.google.com/settings](https://jules.google.com/settings)
2. Encuentra la sección **API Key**
3. Haz clic en **Generate API Key** (o copia tu clave existente)
4. Guarda la clave de forma segura — no se mostrará de nuevo

⚠️ **Importante:** Mantén tu API key secreta. No la subas a control de versiones ni la compartas públicamente.

## Configuración

### Variables de Entorno

Crea o edita el archivo `.env.local` en la raíz del proyecto:

```bash
# .env.local

# API Key de Jules (REQUERIDO)
JULES_API_KEY=tu_api_key_aqui

# URL de la API de Jules (opcional, tiene valor por defecto)
JULES_API_URL=https://jules.googleapis.com/v1alpha

# Configuración de GitHub (opcional, se detecta automáticamente del git remote)
GITHUB_REPO_OWNER=tu-usuario
GITHUB_REPO_NAME=tu-repo
```

## Verificación

Para verificar que la autenticación está funcionando:

1. Asegúrate de que `JULES_API_KEY` esté configurada en `.env.local`
2. Reinicia el servidor de desarrollo: `npm run dev`
3. Intenta hacer una solicitud desde la UI
4. Si ves el error 401, revisa:
   - Que copiaste la API key completa sin espacios extra
   - Que la key no ha sido revocada en settings
   - Que tu cuenta tiene acceso a Jules

## Solución de Problemas

### Error: "401 Unauthorized"

- Verifica que copiaste la API key completa sin espacios
- Verifica que la key no ha sido revocada en [settings](https://jules.google.com/settings)
- Genera una nueva key si es necesario

### Error: "Permission denied"

- Verifica que tu cuenta tiene acceso a Jules
- Verifica que tienes acceso a los recursos solicitados (sessions, sources)

### Error: "Quota exceeded"

- Puedes haber alcanzado los límites de tasa
- Espera un momento antes de hacer más solicitudes

### Error: "JULES_API_KEY is required"

- Asegúrate de que el archivo `.env.local` existe en la raíz del proyecto
- Verifica que la variable se llama exactamente `JULES_API_KEY`
- Reinicia el servidor después de agregar la variable

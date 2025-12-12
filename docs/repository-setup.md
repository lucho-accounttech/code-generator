# Configuración del Repositorio en Jules

Antes de usar la integración con Jules API, necesitas conectar tu repositorio de GitHub a Jules.

## Pasos para Conectar el Repositorio

### 1. Conectar tu Cuenta de GitHub

1. Ve a [jules.google.com](https://jules.google.com)
2. Inicia sesión con tu cuenta de Google
3. Haz clic en **"Connect to GitHub account"** para autorizar Jules a acceder a tus repositorios
4. Durante la autorización, selecciona los repositorios que quieres que Jules pueda acceder
5. Una vez conectado, serás redirigido de vuelta a Jules

### 2. Verificar que el Repositorio está Conectado

Puedes verificar que tu repositorio está conectado usando la API:

```bash
curl -H "x-goog-api-key: TU_API_KEY" \
  "https://jules.googleapis.com/v1alpha/sources"
```

Esto debería devolver una lista de repositorios (sources) conectados a tu cuenta. Cada source tiene un formato como:
```
sources/github-owner-repo
```

### 3. Identificar el Source ID

El código automáticamente detecta el repositorio desde tu git remote, pero puedes verificar manualmente:

1. **Desde git remote** (automático):
   ```bash
   git remote -v
   ```
   El código detectará automáticamente el `owner/repo` desde la URL del remote.

2. **Desde variables de entorno** (si el remote no está configurado):
   ```bash
   # En .env.local
   GITHUB_REPO_OWNER=tu-usuario
   GITHUB_REPO_NAME=tu-repo
   ```

3. **Verificar en la lista de sources**:
   El código buscará un source que coincida con `owner/repo` en la lista de sources de Jules.

## Verificación

Una vez que el repositorio esté conectado, el código debería poder:

1. ✅ Detectar automáticamente el repositorio desde `git remote`
2. ✅ Encontrar el source correspondiente en Jules
3. ✅ Crear sesiones y trabajar con el repositorio

## Solución de Problemas

### Error: "Repository not found in Jules sources"

**Causa:** El repositorio no está conectado a Jules o el nombre no coincide.

**Solución:**
1. Verifica que conectaste tu cuenta de GitHub en [jules.google.com](https://jules.google.com)
2. Verifica que seleccionaste el repositorio correcto durante la autorización
3. Verifica que el `owner/repo` detectado coincide con el que está en Jules:
   ```bash
   # Lista los sources disponibles
   curl -H "x-goog-api-key: TU_API_KEY" \
     "https://jules.googleapis.com/v1alpha/sources"
   ```
4. Si el nombre no coincide, configura manualmente:
   ```bash
   # En .env.local
   GITHUB_REPO_OWNER=owner-correcto
   GITHUB_REPO_NAME=repo-correcto
   ```

### Error: "Could not determine repository owner/repo"

**Causa:** No hay un git remote configurado y no hay variables de entorno.

**Solución:**
1. Configura el git remote:
   ```bash
   git remote add origin https://github.com/owner/repo.git
   ```
2. O configura las variables de entorno:
   ```bash
   # En .env.local
   GITHUB_REPO_OWNER=tu-usuario
   GITHUB_REPO_NAME=tu-repo
   ```

## Formato del Source ID

El Source ID en Jules sigue este formato:
```
sources/github-{owner}-{repo}
```

Por ejemplo:
- Repositorio: `github.com/mi-usuario/mi-repo`
- Source ID: `sources/github-mi-usuario-mi-repo`

El código automáticamente busca y usa el Source ID correcto basándose en el `owner/repo` detectado.

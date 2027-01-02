# Avalon · Cifrado y recuperación

Revisión del 31 de diciembre de 2026. El despliegue principal usa systemd y Node 24 en Linux. El tag `pre-cifrado-2026-12-31` apunta a `82b18e3`. Todo el desarrollo activo y producción viven ahora en `main` (la antigua rama `feat/cifrado-db-sqlcipher` se integró y eliminó). El estado de producción y las referencias concretas de recuperación se guardan en la ficha privada del proyecto en Cerebro.

## Alcance

| Componente | Protección aplicada |
| --- | --- |
| Base de datos | SQLite3 Multiple Ciphers con el formato [SQLCipher v4](https://utelle.github.io/SQLite3MultipleCiphers/docs/ciphers/cipher_sqlcipher/), AES-256 y autenticación por página. Incluye nombres, TOTP, notas, gastos y hashes. |
| WAL y temporales | Páginas del WAL cifradas. El índice compartido SHM contiene metadatos de coordinación. Los temporales de SQLite se mantienen en memoria. Directorio privado 0700 y archivos de datos 0600. |
| Contraseñas y sesiones | Se conserva scrypt con sal individual y comparación en tiempo constante. Las sesiones y los tokens API se identifican en la base por SHA-256. Se ha retirado la contraseña inicial de la configuración de producción. |
| Configuración | [Credenciales de systemd](https://www.freedesktop.org/software/systemd/man/latest/systemd-creds.html) cifradas con la clave del host y TPM2. El servicio carga `kairos-db-key`, `kairos-env` y `kairos-ssh`. La configuración de ejecución se entrega a Node mediante `--env-file` en el directorio de credenciales. Tras configurar las rutas, se retiran del entorno las claves de proveedores y el token del agente antes de lanzar procesos hijo. |
| Servicio | Escucha en loopback detrás de Tailscale Serve. Cookies Secure, HttpOnly y SameSite=Lax. API con `Cache-Control: no-store` y política CSP separada para la web y los archivos servidos. `UMask=0077`, `LimitCORE=0`, `NoNewPrivileges=true`. |
| Entrada pública y 2FA | Preparada en `infra/Caddyfile.example` (`127.0.0.1:3091`, aún sin publicar) con allowlist estricta de API y cabecera `X-Kairos-Public: 1`. La API bloquea login `admin` (401 genérico sin verificar contraseña) y cualquier sesión/token `admin` (403) en esa entrada. `/api/auth/password` y `/api/auth/totp/*` exigen sesión interactiva y activar TOTP revoca las demás sesiones del usuario. |
| Administración | Socket Unix 0600 para consultas de Fail2ban, desbaneo validado y reinicio del host. El gestor web excluye el directorio de datos privado, copias, instantáneas y archivos de entorno y clave SSH. |
| iOS 1.0.1 / 1.0.2 | Sesión ligada al servidor HTTPS con SecureStore. Si falla Keychain, queda en memoria hasta cerrar el proceso. Se eliminan las entradas antiguas de sesión y caché de AsyncStorage y UserDefaults al ejecutar la versión nueva. Las descargas de compartir se limpian al finalizar. `1.0.2` incrusta `KairosWidgets.appex` en modo solo snapshot (sin red ni tokens dentro de la extensión, solo para `admin`). |

La protección alcanza los archivos activos de Kairos. La cuenta de servicio y root pueden acceder a datos descifrados durante la ejecución. El equipo conserva la contraseña de restic para la automatización. Un atacante que consiga tanto el repositorio de copias como esa contraseña puede recuperar también las claves de Kairos. Se necesita custodia independiente de ambos para afrontar la pérdida del equipo.

El cifrado de disco, swap, instantáneas históricas, dispositivos externos, clientes de terceros y archivos del usuario visibles desde el explorador quedan fuera de esta migración. El borrado de archivos antiguos no garantiza la eliminación física de bloques ya escritos. Al tratar una contraseña compartida previamente, cambiarla desde Ajustes, revisar dispositivos y activar TOTP con un método de recuperación disponible.

## Comprobar el servicio

Ejecutar en la raíz del repositorio con el usuario del servicio. No registrar valores de entorno, claves ni respuestas autenticadas.

```bash
systemctl is-active kairos.service kairos-actions.socket kairos-backup.timer
systemctl show kairos -p NRestarts -p UMask -p NoNewPrivileges
curl -fsS http://127.0.0.1:3080/api/health
sudo systemctl start kairos-backup.service
systemctl show kairos-backup.service -p Result
systemctl list-timers kairos-backup.timer
infra/security/test-recovery.sh
```

El ensayo restaura en un directorio privado de tmpfs, usa la clave de restic por tubería, valida la copia, la convierte al formato anterior y abre la API anterior contra esa copia. Añade `--external` (`infra/security/test-recovery.sh --external`) para ensayar la copia del disco externo (`/mnt/hdd-copias/restic/sistema`). Se puede seleccionar un par histórico con `infra/security/test-recovery.sh [--external] ID_BASE ID_CREDENCIALES`. La prueba requiere el compilado de emergencia descrito más abajo. El servicio activo permanece en ejecución.

## Copias y claves

- `kairos-backup.timer` programa la copia a las 03:35 locales con hasta cinco minutos de demora aleatoria. El servicio consolida WAL, obtiene el bloqueo de escritor y reintenta si ha cambiado WAL. Verifica esquema, filas, integridad y claves foráneas antes de entregar a restic el archivo cifrado. Los lectores pueden seguir trabajando. La etiqueta de estas copias es `kairos-db`.
- `kairos-external.timer` (03:55 locales) replica con `restic copy` las etiquetas `kairos-db`, `kairos-recovery` y `kairos-config` hacia `/mnt/hdd-copias/restic/sistema` cuando el disco externo está montado. La réplica general `homelab-externa` solo copia `nocturna`, por eso Avalon mantiene su propia unidad y verificación (`infra/security/test-recovery.sh --external`).
- `infra/security/backup-credentials.sh` empaqueta las tres credenciales directamente en un flujo hacia restic y compara los bytes recuperados. Ejecutarlo tras cada cambio de configuración, clave SSH o clave de base. Etiqueta `kairos-recovery`. Mantener cada versión de clave mientras existan copias que dependan de ella.
- La etiqueta `kairos-config` conserva la unidad previa y el compilado del backend anterior. Las etiquetas propias de Avalon no participan en el borrado automático de instantáneas con etiqueta nocturna. Revisar espacio y retención antes de eliminar versiones.
- En una pérdida total del host se necesita una copia independiente del repositorio y su contraseña. En la máquina de sustitución, restaurar la configuración y las credenciales de una pareja de copias previamente verificada. Para cada nombre, canalizar el miembro de `kairos-recovery.tar` desde `restic dump` y `tar -xOf` directamente a `systemd-creds encrypt --with-key=host+tpm2 --tpm2-pcrs= --name=NOMBRE - DESTINO`. Guardar los tres archivos en `/etc/credstore.encrypted/` con propietario root y modo 0600. Comprobar la salida de cada operación con `set -o pipefail`. Verificar la base restaurada antes del arranque.
- La configuración TPM no fija PCR concretos. Permite actualizar el arranque sin depender de un valor de PCR. Probar restauración antes de sustituir la placa, borrar el TPM o reinstalar el sistema.

## Migración controlada

Usar solo al convertir una instalación anterior. Para una base que ya esté cifrada usar `verify` o `snapshot`. No regenerar su clave.

1. Preparar las dependencias con `npm ci`, probar `npm run typecheck` y `npm test` en una copia de trabajo aislada. Conservar el compilado anterior en `apps/api/dist-pre-82b18e3/` antes de sustituir `apps/api/dist/`. Preparar una copia recuperable de los datos. Mantener el proyecto y sus dependencias fuera del directorio de datos.
2. En la primera instalación generar una clave aleatoria de 32 bytes codificados en 64 caracteres hexadecimales. Canalizar `openssl rand -hex 32` directamente a `systemd-creds encrypt`. La clave se usa como frase hexadecimal. Cambiar su representación impide abrir la base. Cifrar la configuración sin la contraseña de alta inicial y la clave SSH con nombres distintos. Antes de retirar originales, comprobar la recuperación con restic.
3. Instalar la unidad de `infra/kairos.service` y las unidades de `infra/security/` como root en `/etc/systemd/system/`. Instalar `kairos-actions.py` en `/usr/local/lib/kairos/actions.py` con propietario root y modo 0644. Ajustar rutas, usuario y grupos si cambia la instalación. Validar con `systemd-analyze verify`. La unidad usa `KAIROS_DB_MUST_EXIST=true` para rechazar una base ausente o vacía.
4. Detener todos los escritores y ejecutar la siguiente conversión como usuario del servicio. Requiere espacio libre en tmpfs y en el volumen de datos. En el host de producción el comando se lanza desde el repositorio.

```bash
sudo systemctl stop kairos.service
infra/security/harden-permissions.sh
sudo systemd-run --quiet --wait --collect --pipe -p User=orca \
  -p LoadCredentialEncrypted=kairos-db-key --working-directory="$PWD" \
  /usr/local/bin/node infra/security/migrate-db-encryption.mjs encrypt /srv/datos/kairos/kairos.sqlite
```

5. La conversión trabaja con una copia en tmpfs y comprueba el contenido al reabrirlo. Conserva una copia cifrada en `rollback-*/kairos.sqlite` y sustituye la base por renombrado atómico dentro del volumen. En caso de error, identificar primero el formato resultante y mantener los archivos auxiliares junto al original.
6. Con el código nuevo compilado y las credenciales instaladas, ejecutar `sudo systemctl daemon-reload`, `sudo systemctl start kairos.service` y `sudo systemctl enable --now kairos-backup.timer`. Ejecutar las comprobaciones anteriores y validar HTTPS desde la tailnet.

## Reversión de emergencia

**Si la base actual es legible**, conservar las escrituras posteriores a la migración. Desde la raíz del proyecto y como usuario del servicio, verificar primero el ensayo y ejecutar únicamente en caso de necesitar volver al código anterior.

```bash
infra/security/test-recovery.sh
infra/security/rollback-db-encryption.sh --restore-current
```

El script verifica la base, detiene servicio y copias, guarda una copia cifrada reciente, convierte los datos actuales a SQLite convencional y selecciona el compilado previo mediante `kairos.service.d/rollback.conf`. Se mantienen la configuración y la clave SSH bajo credenciales de systemd. La versión anterior usa sudo para las acciones locales, por lo que la reversión desactiva temporalmente NoNewPrivileges. Se deshabilita la copia diaria cifrada. Comprobar el estado, el número de recordatorios y el uso de los tokens. **Mientras dure esta reversión la base activa queda en claro.**

Para reaplicar la protección, parar el servicio anterior y repetir la conversión con la misma clave. Una vez verificada, retirar exclusivamente el archivo `rollback.conf` creado por el script, recargar systemd, iniciar Avalon, reactivar el temporizador y repetir el ensayo de recuperación.

**Si la base actual está dañada**, elegir explícitamente una copia histórica. Se perderán los cambios posteriores a esa copia. Restaurarla primero en otra ruta, comprobarla con el modo `verify` y su clave correspondiente. Con el servicio y el temporizador parados, conservar el conjunto averiado completo (base, WAL y SHM) en un directorio privado independiente antes de instalar el archivo validado como `orca:orca` con modo 0600. Arrancar con la versión cifrada y comprobar el servicio. Nunca mezclar una base restaurada con auxiliares de otra versión.

## Otros entornos

En desarrollo o Docker se admite `KAIROS_DB_KEY_FILE` con la ruta interna del secreto o `KAIROS_DB_KEY` como alternativa de desarrollo. Usar permisos restrictivos y una clave diferente por entorno. Para inicializar una base vacía, definir las credenciales de alta y permitir la creación solo durante ese primer arranque. Eliminar la contraseña de alta y exigir la existencia de la base en los siguientes arranques. La protección TPM del homelab corresponde a su servicio systemd.

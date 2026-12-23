# Txokoan 2026 en el servidor de Xuplus (copia aparte)

Esta rama (`txokoan-2026`) es una **instalación aparte** del juego de la comida, junto a DaerosQuiz y sin tocarlo:

| | DaerosQuiz (Xuplus, no se toca) | Txokoan 2026 (esta rama) |
|---|---|---|
| Ruta | `/daerosquiz` | `/txokoan` |
| Puerto | 3002 | **3012** (o el que esté libre en `pages.json`) |
| pm2 | `daerosquiz` | `txokoan` |
| Datos | `~/.local/share/daerosquiz` | `~/.local/share/txokoan` |
| Carpeta del código | la suya | otra: `~/txokoan` |

Nunca se escribe en las ramas de Xuplus: todo el trabajo y las actualizaciones van a **esta rama**.

## 1. El código (una vez)
Como el usuario de despliegue, en el servidor:
```sh
git clone -b txokoan-2026 https://github.com/enekow88/DaerosQuiz.git ~/txokoan
cd ~/txokoan && bash deploy/setup.sh      # ya trae APP_NAME=txokoan, PORT=3012, BASE_PATH=/txokoan
DATA_DIR=~/.local/share/txokoan npm run create-admin   # la cuenta para abrir la partida
```
Si Xuplus prefiere tenerlo en **su** GitHub, crea una rama nueva en su repo (nunca `main`):
```sh
git fetch https://github.com/enekow88/DaerosQuiz.git txokoan-2026
git push origin FETCH_HEAD:refs/heads/txokoan-2026
```
y entonces el `git clone` de arriba apunta a `Xuplus/DaerosQuiz`. Las actualizaciones llegarían como pull request **a esa rama**.

## 2. La ruta (Xuplus, en ElNuevos)
Una entrada nueva en `pages.json` (no cambia la de daerosquiz): ruta `/txokoan` → `localhost:3012`, auto-deploy con
`deploy/redeploy.sh` desde `~/txokoan` en la rama `txokoan-2026`. Referencia: `deploy/Caddyfile`.

## 3. Lo privado (caras y voces: nunca en git)
Desde el portátil del organizador, con acceso SSH:
```sh
bash deploy/subir-privado.sh usuario@servidor
```
Repetirlo si cambian el paquete de avatares o las tomas de la radio.

## 4. El quiz
El organizador entra en `https://elnuevos.es/txokoan`, importa el quiz (lo prepara Claude, sin abrir el editor) con
`settings.avatarPack = "txokoan2026"` y comprueba que la radio suena en una partida de prueba.

## Actualizar
Push a `txokoan-2026` → el auto-deploy reconstruye y reinicia `txokoan` (espera si hay una partida en marcha).
Antes de la comida: congelar, nada de cambios.

# Локальная проверка Rector Core

Используйте Node.js `^20.19.0 || >=22.12.0` и запускайте команды из корня репозитория.

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run test:package
```

`npm run build` собирает ядро в `dist/` и модель в `packages/model/dist/`. `npm run test:package` упаковывает оба результата и устанавливает архивы в отдельный временный проект. Проверка охватывает публичные входы, стили, объявления TypeScript и состав пакетов.

## Демо и документация

`docs/` — отдельный VitePress-проект. Его манифест перечисляет пакеты, которые используются в демо. Для проверки конструктора команды запустите `node --test docs/tests/install-command.test.mjs`.

Когда пакеты опубликованы, выполните в `docs/` команды `npm install --ignore-scripts` и `npm run dev`. Для публикации сайта с ветки `master` запустите `Deploy Rector demo` в GitHub Actions. Сборка использует префикс `/editor/`.

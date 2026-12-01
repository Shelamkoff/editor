# Локальная проверка Rector

## Текущая проверка v2

Для полного прогона используйте поддерживаемую версию Node.js 22 или 24. Браузерные раннеры используют глобальный `WebSocket`. Диапазон версий для установки и сборки пакета — `^20.19.0 || >=22.12.0`. Выполните команды из корня репозитория.

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run test:types
npm run test:package
npm run test:browser
npm run test:docs
npm run docs:check
node benchmarks/bundle-budget.mjs --enforce
```

Для браузерных проверок нужен установленный Chrome или Chromium. При необходимости задайте `EDITOR_CHROME_PATH` с путём к исполняемому файлу.

`npm run test:package` собирает архив и устанавливает его в новый проект. Для этой проверки npm скачивает зависимости из реестра.

Демо запускается командой `npm run docs:dev -- --port 5187 --strictPort`. Оно доступно по адресу [http://127.0.0.1:5187/ru/#demo](http://127.0.0.1:5187/ru/#demo).

## Ручное сравнение версий

Сценарии `scripts/parity/` проверяют текущие исходники относительно закреплённых версий. Если в клоне отсутствует базовый коммит спецификации, загрузите историю ветки командой `git fetch origin refactor/rector-v2-architecture`. Для сравнения используйте чистый checkout и установленный Playwright. Если Playwright установлен вне репозитория, укажите путь к его ESM-модулю в `EDITOR_PLAYWRIGHT_PATH`.

```bash
rector_compare_dir=$(mktemp -d)
mkdir "$rector_compare_dir/v1" "$rector_compare_dir/spec-baseline"
git archive 5e5c7f8d2d9e9a6cf2f95cfb7fd67aba227fa340 | tar -x -C "$rector_compare_dir/v1"
git archive e981ff308000c1d92d7e820df95113c1e19bcee8 | tar -x -C "$rector_compare_dir/spec-baseline"
export EDITOR_V1_ROOT="$rector_compare_dir/v1"
export EDITOR_SPEC_BASELINE_ROOT="$rector_compare_dir/spec-baseline"
for rector_comparison in block-roundtrip gallery-caption-order presentation-values; do
  node "scripts/parity/$rector_comparison.mjs" > "$rector_compare_dir/$rector_comparison.json"
done
node scripts/parity/verify-gallery-caption-order-classifiers.mjs "$rector_compare_dir/gallery-caption-order.json"
```

Сценарий клавиатурного ввода в Table читает исходники из объектов Git. Перед запуском восстановите закреплённые объекты из входных данных сравнения.

```bash
python3 scripts/parity/reference-sources/table-keyboard/restore-reference.py
node scripts/parity/table-keyboard-parity.mjs
```

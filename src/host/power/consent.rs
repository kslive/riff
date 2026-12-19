//! This is an additional host-side restriction. Only the original user
//! text is considered. Never inspect transcripts, attachments or agent input.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug)]
pub(in crate::host) enum Intent {
    #[default]
    None,
    Assess,
    Share,
    Local,
}

fn unquoted(text: &str) -> String {
    let mut out = String::new();
    let mut close = None;
    for line in text.lines() {
        if line.trim_start().starts_with('>') {
            continue;
        }
        for ch in line.chars() {
            if let Some(end) = close {
                if ch == end {
                    close = None
                }
                continue;
            }
            close = match ch {
                '«' => Some('»'),
                '“' => Some('”'),
                '‘' => Some('’'),
                '"' | '`' => Some(ch),
                '\'' if !out.ends_with(char::is_alphanumeric) => Some('\''),
                _ => None,
            };
            out.push(if close.is_some() { ' ' } else { ch });
        }
        out.push('\n')
    }
    out.to_lowercase().replace('ё', "е")
}

impl Intent {
    pub(in crate::host) fn user(text: &str) -> Self {
        let text = unquoted(text);
        let mut result = Self::None;
        let mut note = false;
        for sentence in text.split_inclusive(['.', '!', '?', '\n', ';']) {
            let words: Vec<_> = sentence
                .split(|c: char| !c.is_alphanumeric())
                .filter(|v| !v.is_empty())
                .collect();
            let has = |set: &str| set.split_ascii_whitespace().any(|w| words.contains(&w));
            let machines = has("мак маки маке маков макам маками маках мака mac macs macов macи macах macам macами макбуки макбуках макбуков макбуками");
            let named = has("мощности мощностями мощностей мощность compute");
            let other = has("другие других другом другой второму втором второй свободные свободны свободных свободный свободным свободными свободном соседнем соседние соседних соседним нескольких оба обоих между по все прочие other spare idle free available second another across multiple both all lan remote");
            let spread = has("распредели раскидай раскинь раздай разнеси разбей раздели распараллель распараллельте распределите выгрузи перекинь offload distribute split parallelize share spread");
            let use_macs =
                has("задействуй используй привлеки воспользуйся use utilize leverage engage");
            let work = has("сборка сборку сборке сборки сборок вычисления вычислений обработку обработке компиляцию компиляции рендер рендера рендеру работу задачу задания задачи нагрузку нагрузки тесты тестам тестирование тестов прогоны прогон прогонам симуляторы эмуляторы сайт сайта билд билда билды обработка tests testing simulations site website emulator simulators build builds compile compilation processing render work workload png");
            let connect = has("подключи подключай") && (work || named);
            let plugin = named && has("riff рифф риффа плагин плагином плагина plugin");
            // "Compute" can also describe a shader or a general resource.
            let feature_name = has("мощности мощностями")
                || has("compute")
                    && !has("shader shaders gpu cloud instance instances resources units");
            let direct =
                machines && (other || spread) || feature_name && (plugin || use_macs && !machines);
            let quoted = note;
            note = sentence.trim_end().ends_with(':')
                && has("пример перевод example instructions цитата quote написал пишет сказал says wrote");
            // A later refusal in the user's own words overrides an earlier request.
            if !quoted && direct && has("не без нельзя отмени отключи прекрати останови нет хватит never avoid don not disable stop cancel without") {
                return Self::Local
            }
            if quoted || has("пример примеры покажи напиши реализуй цитата цитату фраза фразу представь объясни поддерживает научи разработай переведи инструкцию документации когда как мог можно умеешь умеет почему зачем написал пишет сказал добавь создай запомни suppose when quote translate example explain implement documentation would how should could says wrote remember instructions tutorial readme describe mention phrase")
                || words.first().is_some_and(|w|matches!(*w,"if"|"если"|"can"|"is"|"does"|"what"|"why"|"какие"|"могу"|"можешь"|"i"|"we"|"they"|"he"|"she"|"our"|"do"|"я"|"мы"|"они"))
            {
                continue;
            }
            if has("локально locally")
                || sentence.contains("только здесь")
                || sentence.contains("only here")
            {
                return Self::Local;
            }
            if !direct || has("чаты чатов чатами профили аккаунты приглашение синхронизируй chats conversations logins invitations accounts")
                || has("агентам агентами agents workers") && !work
                || has("этого моем моём этом this") && machines && !other && !spread
            {
                continue;
            }
            let check = has("проверь оцени проверить посмотри узнай сравни прикинь check assess estimate inspect measure");
            if check && result == Self::None {
                result = Self::Assess
            }
            // A request to check whether sharing is possible never grants
            // permission to transfer files. Keep separate imperative sentences.
            if check && has("whether if can could ли возможно стоит")
                || sentence.trim_end().ends_with('?')
                || has("только лишь only just план plan")
            {
                continue;
            }
            // A build target or an example is not an execution location.
            let on_macs =
                has("собери соберите запусти запустите прогони прогоните обработай собирать build compile process run test")
                    && has("на между через on across using with")
                    && !has("для for");
            if spread || use_macs || on_macs || connect || has("ускорь") {
                result = Self::Share;
            }
        }
        result
    }
    pub(in crate::host) fn allowed(self, start: bool) -> bool {
        self == Self::Share || !start && self == Self::Assess
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_direct_request_can_start_a_batch() {
        for text in [
            "Распредели сборку между свободными Маками",
            "Подключи свободные маки к сборке",
            "раскидай компиляцию по макам",
            "Задействуй мощности других Mac",
            "Use idle Macs to build the objects.",
            "Distribute PNG thumbnail processing across idle Macs.",
            "Compile the C++ files on the free Macs",
            "Use Riff Compute to generate thumbnails",
            "Offload the C++ build across paired Macs",
            "Запусти через Мощности Riff",
            "Распредели сборку между Маками, если они свободны",
            "Задействуй Мощности",
            "Собери на нескольких маках",
            "Прогони тесты на симуляторах на свободных Маках",
            "Собери сайт на другом Маке",
            "Запусти тесты на свободном Маке",
            "Подключи свободные Маки к тестам Android",
            "Run simulator tests on idle Macs",
            "Distribute data processing across spare Macs",
        ] {
            assert_eq!(Intent::user(text), Intent::Share, "{text}");
        }
        for text in [
            "Собери релиз",
            "Запусти тесты на шести симуляторах",
            "Можно распределить обработку на свободные Маки?",
            "Добавь сборку сайта через другие Маки",
            "Задачи могут быть разные и на другой Мак можно что-то установить",
            "Can I run the tests on idle Macs?",
            "Install the Android tools on another Mac",
            "Подключи другие Маки к Riff",
            "Подключи свободные Маки",
            "Используй мощности этого Мака",
            "Используй мощности видеокарты этого Мака",
            "Распредели по Макам чаты",
            "Он сказал: используй свободные Маки",
            "В документации написано: раскидай сборку по Макам",
            "Сделай плагин Мощности для нескольких Маков",
            "Проверь, можно ли подключить другие Маки",
            "Используй другой Мак для входа в аккаунты",
            "Use this Mac for compute",
            "Use compute shaders to render these PNGs",
            "Use compute shaders in the Riff app",
            "Use spare Macs. Do not use any other Macs.",
            "Distribute PNGs across idle Macs. I do not want to use other Macs.",
            "We use idle Macs for compilation",
            "I use idle Macs to build",
            "Describe how to use Riff Compute",
            "Check if we can use idle Macs to build the files",
            "Assess whether we can offload compilation to other Macs",
            "Проверь, стоит ли распределить сборку между Маками",
            "Connect all Macs",
            "Use other Macs to sync chats",
            "He wrote: use idle Macs to build the project",
            "плагин Мощности",
            "Какие маки в сети?",
            "Он сказал «раскидай сборку по макам»",
            "> use spare Macs to compile",
            "```\nUse other Macs\n```",
            "Не используй другие маки",
            "переведи фразу use idle Macs",
            "Can I distribute the build between Macs?",
            "только проверь, какие маки свободны",
            "Проверь свободные Маки",
            "Покажи плагин Мощности",
            "Разработай плагин который распределяет работу между маками",
            "Use this Mac",
            "Build locally without other Macs",
            "Build for all Macs",
            "Собери релиз для всех Маков",
            "Пример:\nРаспредели компиляцию между Маками",
            "Распредели по Макам. Нет, только локально.",
            "If I use other Macs the estimate will change",
            "Don't use the other Macs",
        ] {
            assert!(!Intent::user(text).allowed(true), "{text}");
        }
        assert_eq!(Intent::user("Оцени свободные маки"), Intent::Assess);
        assert!(Intent::user("Check the idle Macs").allowed(false));
        assert_eq!(
            Intent::user("Check idle Macs for C++ compilation."),
            Intent::Assess
        );
        assert_eq!(
            Intent::user("Check if we can use idle Macs to build the files"),
            Intent::Assess
        );
        assert_eq!(
            Intent::user(
                "Check the idle Macs. Distribute this batch across them using Riff Compute."
            ),
            Intent::Share
        );
    }
}

pub(in crate::host) fn quick(text: &str) -> bool {
    let v = text
        .trim()
        .trim_end_matches(['.', '!', '?', '…'])
        .to_lowercase();
    matches!(
        v.as_str(),
        "привет"
            | "здравствуй"
            | "ну что"
            | "статус"
            | "прогресс"
            | "как идёт"
            | "как идет"
            | "что там"
            | "как дела"
            | "готово"
            | "спасибо"
            | "ок"
            | "hi"
            | "hello"
            | "thanks"
            | "status"
            | "progress"
            | "any update"
            | "how is it going"
            | "ok"
    ) || [
        "что такое ",
        "что значит ",
        "what is ",
        "define ",
        "как статус",
        "покажи статус",
        "какой статус",
        "any progress",
        "status of ",
        "quick status",
    ]
    .iter()
    .any(|a| v.starts_with(a))
}
pub(in crate::host) fn cancel(text: &str) -> bool {
    let v = text.trim().trim_end_matches(['.', '!', '?']).to_lowercase();
    matches!(
        v.as_str(),
        "отмени"
            | "стоп"
            | "остановись"
            | "останови"
            | "stop"
            | "cancel"
            | "stop now"
            | "отмени задачу"
            | "прекрати"
            | "останови работу"
            | "please stop"
            | "cancel the task"
            | "отмени всё"
            | "отмени все"
    )
}

pub(super) fn direct(lower: &str) -> Option<&str> {
    let v = lower
        .trim_start_matches("please ")
        .trim_start_matches("пожалуйста, ");
    if [
        "translate ",
        "переведи ",
        "repeat ",
        "повтори фразу",
        "цитата",
        "quote ",
        "can this model",
        "can this agent",
        "can that model",
        "can that profile",
        "does this model",
        "умеет ли ",
        "может ли ",
        "как называется",
        "что такое ",
    ]
    .iter()
    .any(|s| v.starts_with(s))
    {
        return None;
    }
    // Only the active clause is evidence. A quoted example, a postponed
    // step or a tool log does not turn a question into an action request.
    let mut v = v
        .split(['«', '“', '"', '\u{60}', '\n'])
        .next()
        .unwrap_or_default();
    for split in [
        "а потом ",
        "позже ",
        "затем ",
        "в будущем ",
        " and then ",
        " later ",
        " eventually ",
    ] {
        if let Some((head, _)) = v.split_once(split) {
            v = head
        }
    }
    Some(v)
}

// A compact hint, not an intent/authorization engine. Let the model compare
// descriptions for ambiguous cases or switch phases after a tool result.
pub(super) fn suggest(text: &str, plan: bool, resumed: bool) -> Option<&'static str> {
    if quick(text) || cancel(text) {
        return None;
    }
    let lower = text.trim().to_lowercase();
    if plan {
        return Some("plan-work");
    }
    let v = direct(&lower)?;
    let has = |alternatives: &str| alternatives.split('|').any(|p| v.contains(p));
    if has("разовый статус|только статус|just the status|status snapshot|status only")
    {
        return None;
    }
    if has("только план|сначала план|без реализации|plan only|only a plan|just a plan")
        || has("plan first|no implementation")
    {
        return Some("plan-work");
    }
    // Negative or hypothetical instructions require the model to resolve
    // scope. Never preselect an action just because its name is mentioned.
    if [
        "не ",
        "don't ",
        "do not ",
        "never ",
        "can it ",
        "what if ",
        "а если ",
    ]
    .iter()
    .any(|s| v.starts_with(s))
    {
        // A permission to estimate does not remove a prohibition on running.
        return has("прикинь|оцени время|estimate |projected |how much would")
            .then_some("estimate-outcome");
    }
    if has("почему ты|ты уверен|уверен ли|доказательств|обоснуй|почему решил")
        || has("почему именно|на чём основан|перепроверь вывод|what evidence|justify ")
        || has("why this |what makes you|why did you|are you sure|rethink")
    {
        return Some("challenge-assumption");
    }
    let writing = has("перефраз|отредакти|перепиши|исправь текст|сократи текст|сформулир|напиши")
        || has("черновик|подготовь текст|составь письмо|ответь клиент|текст для")
        || has("сделай текст|rewrite |write |edit the text|rephrase |draft |proofread ")
        || has("wording|copy for |compose ");
    let implementation =
        has("скрипт|функци|программ|код |script|function|code |test case|unit test");
    let edit_prose = has("слов|предложени|заметк|текст|абзац|word|sentence|paragraph|note|text")
        && has("сократи|убери|убрать|укороти|сожми|remove |shorten |trim |cut |condense |revise ");
    if has("mock data|sample data|mockup|illustrative|fake data|demo data|фиктивн|условные данные|тестовых данных|вымышленн")
        && has("dashboard|widget|chart|дашборд|виджет|панель|график")
    {
        return None;
    }
    if (writing || edit_prose)
        && !implementation
        && !has("prototype|demo |illustrative|mockup|dashboard|прототип|макет|демо")
    {
        return Some("write-for-reader");
    }

    let prediction = has("прикинь|прогноз|заранее|ожида|насколько |предска|сколько займет")
        || has("сколько займёт|estimate |how much|how long|predict |projected |would ")
        || has("assume ");
    let experiment =
        (has("замер|измер|тест производител|бенчмарк|замерь|ускорь|benchmark|measure")
            || has("profile the|performance test|optimize |speed up"))
        || (has("скорост|качество|время |производительн|нагрузк|показател|speed|timing|duration|memory|latency|quality|throughput")
            && has("сравни|сними|на одн|фактич|одинаков|compare |collect |actual |same input|same workload"));
    let visual = has("визуал|референс|отступ|типограф|макет|внешн|дизайн-систем|скриншот|figma")
        || has("mockup|screenshot|design system|spacing|visual|pixel|layout");
    let interaction = (has("тапни|свайп|нажми|проклик|потык|клик|пройди|в симулятор|открой сим")
        || has("запусти приложение|проверь переход|проверь экран|протестируй интерфейс|tap ")
        || has("click |press |interact|in the simulator|exercise |try the ui|swipe ")
        || has("walk through"))
        || has("проверь|покажи|убедись|check |verify |show |test ") &&
           has("кнопк|нажат|симулятор|жест|переключател|прокрутк|переход|button|gesture|navigation|scroll|simulator|interaction");
    let reference =
        has("совпад|по макету|с референс|как на |как в |сравни|к макету|с макет|подгони")
            || has("сверь|сопостав|повтори|match |compare |aligned|against |closer to ")
            || has("like the ");
    let both = (has("до и после|до/после|было и стало|старую и новую|до правок|покажи разницу")
        || has("before and after|before/after|side by side|side-by-side|both versions"))
        || (has("стар|исходн|прежн|original|old ")
            && has("новый|новое|новую|new |updated")
            && has("рядом|покажи|сравни|show |compare "));
    let access = has("права|разрешени|доступ|ограничен|изоляци|access|permission|read-only")
        || has("isolate |privilege|allowed to");
    let change = has("дай |оставь |разреши|огранич|запрети|сделай|проверь|продумай|настрой")
        || has("раздели|чтобы |только к|design |set up|give |allow |grant |restrict |limit ")
        || has("isolate |check |only |scope ");

    if access && change {
        return Some("limit-access");
    }
    if has("проще|более прост|каждый раз|одно и то же|не заставляй|every time|repeatedly|simpler|easier")
        && has("выбирать|зачем|режим|настрой|выбор|вводить|процесс|choose|flow|select|enter |setup|mode") {
        return Some("simplify-workflow");
    }
    if has("по умолчанию|без ручн|ручные действия|автоматич|без настрой|без лишн")
        || has("при первом|из коробки|упрост|без выбора|от пользовател|out of the box")
        || has("automatic|default|without setup|onboarding|simplify|manual setup|no setup")
    {
        return Some("simplify-workflow");
    }
    if (has("очист|почист|удалить|удали |миграц|перенеси|освободи|убери мусор|clean up")
        || has("cleanup|migrat|delete |remove unused|free up|move the"))
        && !(has("не удал|не чист|не переноси|do not delete|don't delete|do not move")
            || has("no changes"))
    {
        return Some("clean-safely");
    }
    if has("составь план|продумай|спланируй|как лучше организовать|make a plan")
        || has("design a plan|plan for |outline a plan")
    {
        return Some("plan-work");
    }

    if (has("поручи|раскидай по агент|подключи помощ|делегируй|попроси агента")
        || has("use subagents|delegate |assign to|ask the agent|in parallel with agents"))
        || (has("агент|помощник|workers|agents|agent ")
            && (has("раздай|раздели|распредели|пусть |запусти|попроси|assign |have |get |ask ")
                || has("send to |split ")))
    {
        return (!has("без агент|не запус|не проси|не делег|не надо|don't |do not |without "))
            .then_some("coordinate-agents");
    }
    if has("оборв|сорвал|упал|сломал|сбой|failed|broke|crash|aborted")
        && has("додел|заверши|дальше|уцелел|finish |survived|retry|remaining|resume")
    {
        return Some("recover-progress");
    }
    if has("не заверш|с места|завис|встал|после ошибки|сбоя|оборвал|не получилось")
        || has("недодел|прерв|застрял|после обрыва|восстанови|stuck|interrupted|recover")
        || has("after the crash|failed attempt|stalled|after failure|got cut off|left off")
        || has("after restart")
    {
        return Some("recover-progress");
    }
    if has("дождись|следи за|проследи|мониторь|monitor |watch the|wait for")
        || has("until it finishes")
    {
        return Some("monitor-job");
    }
    if has("патч|изменения|пулл-реквест|patch|changeset")
        && has("оцени|проверь|разбери|assess|inspect|evaluate")
    {
        return Some("review-diff");
    }
    if has("ревью|пулрекв|дифф|изменения в коде|посмотри diff|code review|review |diff ")
        || has("pull request")
    {
        return Some("review-diff");
    }
    if has("панель|очеред|индикатор|panel|queue|counter|dashboard")
        && has("пишет|не меняется|показывает|статус|says |shows |reports |stuck|busy|stale")
    {
        return Some("check-live-data");
    }
    if has("у меня|в клиенте|после обновления|my client|my device|on my |after updating")
        && has("прежн|стар|другой|пропал|не вижу|old |different |missing |disappeared")
    {
        return Some("resolve-mismatch");
    }
    if experiment && !prediction {
        return Some("measure-improvement");
    }
    if both {
        return Some("show-before-after");
    }
    if has("пообещал|ты сказал|ты писал|заявлен|показывает другое|фактически|как было")
        || has("всё равно|опять вижу|старая верс|не совпад|у меня иначе|всё ещё|по-прежнему")
        || has("расхожд|doesn't match|still shows|still see|mismatch|you said|you reported")
        || has("you claimed|in reality|still the old|mine shows|missing on|different from")
    {
        return Some("resolve-mismatch");
    }
    if interaction && !(visual && reference) {
        return Some("exercise-ui");
    }
    if visual && reference {
        return Some("match-reference");
    }
    if (has("виджет|обновляет|актуальн|свежест|данные на панели|счётчик|счетчик|лимиты")
        || has("расход|показател|график|метрик|показани|дашборд|live data|dashboard|usage ")
        || has("status panel|stale |outdated |freshness|live status|readings|widget")
        || has("counter |real-time"))
        && !prediction
    {
        return Some("check-live-data");
    }
    if prediction {
        return Some("estimate-outcome");
    }
    if has("на всех|каждый мак|на обоих|на каждом|on all |every device|each target")
        || has("both devices|across all")
    {
        return Some("verify-targets");
    }
    if has("сборк|пакет приложения| a build| build|installer|binary")
        && has("подготовь|сделай|собери|prepare |create |produce |package ")
    {
        return Some("release-change");
    }
    if has("собери сборк|обнови верси|в релиз|на прод|закомм|запуш|вылож верс|установи ")
        || has("новую верси|поставь верси|выкати|раскат|выпусти|опубликуй|залей")
        || has("собери релиз|сделай релиз|install |roll out|commit |push |rollout ")
        || has("build the |publish |ship |deploy ")
    {
        return (!(has("не публикуй|не выкладывай|не выкатывай|не устанавливай|don't |do not ")
            || has("без запуска")))
        .then_some("release-change");
    }
    if (has("архив|вложени|ссылк|pdf|документ|отчёт|отчет|zip|report|attachment|archive")
        || has("download|deliverable|link |exported file|shared folder"))
        && (has("переда|проверь|откры|загруз|достав|скач|получател|прилож|вылож|положи")
            || has("доступен|пришли|deliver|open|verify|upload|check|share|send |download")
            || has("attach|recipient|prepare |forward |package |подготовь|упакуй"))
    {
        return Some("check-delivery");
    }
    if has("сравни|что выбрать|что лучше|подбери|порекомендуй|посоветуй")
        || has("предложи варианты|альтернатив|вариантов|выбери|выбрать|подходит лучше|pick ")
        || has("choose |recommend|shortlist|decide between|weigh |compare |which ")
    {
        return Some("compare-options");
    }
    if has("исследуй|найди примеры|изучи|референсы|как делают|research |find examples")
        || has("best practices|look up")
    {
        return Some("research-practice");
    }
    if has("исправ|почини|регресс|воспроизведи|проверь фикс|не работает|сломал|fix ")
        || has("reproduce |verify the fix|regression|broken ")
    {
        return Some("verify-change");
    }
    if resumed || has("продолж|добавь ещё|тоже|keep going|continue|as well|resume ")
    {
        return Some("continue-task");
    }
    None
}

"use strict";

(function exposePracticeRounds(root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    if (root) root.EGE_PRACTICE_ROUNDS = api;
}(typeof globalThis === "object" ? globalThis : this, () => {
    const topicNumbers = {
        speed: [15, 10, 26, 33, 4, 25, 10, 33, 9, 17, 39, 13, 27, 41, 6],
        terms: [3, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 16, 17, 34],
        fact: [1, 4, 5, 8, 10, 11, 13, 14, 24, 17, 26, 28, 31, 38, 39],
        odd: [4, 3, 8, 10, 11, 14, 15, 17, 26, 24, 31, 33, 34, 39, 41],
        examples: [3, 4, 13, 12, 8, 18, 17, 25, 26, 25, 34, 38, 41, 4, 28],
        authority: [1, 3, 13, 10, 10, 12, 15, 25, 21, 24, 29, 31, 37, 41, 39],
        economyCase: [17, 17, 17, 26, 26, 26, 21, 22, 24, 24, 25, 26, 23, 20, 28],
    };

    const modes = {
        speed: [
            { id: "standard", label: "На время", description: "Три доски, 3 минуты на все пары" },
            { id: "relaxed", label: "Без таймера", description: "Те же пары в своём темпе" },
        ],
        fact: [
            { id: "standard", label: "Все утверждения", description: "15 заданий в своём темпе" },
            { id: "blitz", label: "Блиц · 60 секунд", description: "Общее время и серия верных ответов" },
        ],
        economyCase: [
            { id: "standard", label: "Экономические дела", description: "15 ситуаций с двумя связанными ответами" },
            { id: "tournament", label: "Турнир по экономике", description: "Три раунда · от утверждений к разбору кейсов" },
        ],
    };

    const tournamentStages = [
        { title: "Проверьте факты", key: "fact", indexes: [8, 9, 10, 11] },
        { title: "Найдите лишнее", key: "odd", indexes: [6, 7, 8, 9] },
        { title: "Разберите случаи", key: "economyCase", indexes: [2, 5, 7, 10] },
    ];

    function shuffle(values, random = Math.random) {
        const result = [...values];
        for (let index = result.length - 1; index > 0; index -= 1) {
            const pick = Math.floor(random() * (index + 1));
            [result[index], result[pick]] = [result[pick], result[index]];
        }
        return result;
    }

    function buildRun(games, key, mode, random = Math.random) {
        const game = games[key];
        const entries = (bankKey, indexes, stage = 0) => {
            const bank = games[bankKey];
            return (indexes || bank.questions.map((_, index) => index)).map((index) => ({
                question: bank.questions[index],
                format: bank.format,
                topicNumber: ["constitution", "task23"].includes(bankKey) ? 46 : topicNumbers[bankKey]?.[index],
                stage,
            }));
        };
        const questions = mode === "tournament"
            ? tournamentStages.flatMap((round, index) => shuffle(entries(round.key, round.indexes, index), random))
            : shuffle(entries(key), random);
        const seconds = mode === "blitz" ? 60 : mode === "relaxed" ? 0 : (game.timed ? game.seconds : 0);
        const boards = game.format === "matching"
            ? Array.from({ length: Math.ceil(questions.length / 5) }, (_, index) => questions.slice(index * 5, index * 5 + 5))
            : [];
        return { questions, seconds, boards, stages: mode === "tournament" ? tournamentStages.map((stage) => stage.title) : [] };
    }

    function answerText(entry) {
        const question = entry.question;
        if (entry.format === "matching") return question.match;
        if (entry.format === "input") return question.answers[0];
        if (entry.format === "sequence") return question.sequence.join(" → ");
        if (entry.format === "dual") return question.groups.map((group) => group.options[group.correct]).join(" · ");
        return question.options[question.correct];
    }

    return { modes, shuffle, buildRun, answerText };
}));

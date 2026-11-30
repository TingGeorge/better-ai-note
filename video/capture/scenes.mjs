// The notes the film's demos start from. Each is drawn once on the real page with the app's own
// tools, then kept as a scene file, so a recorded AI take and its later replay see the same ids.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { callAsApp } from "../../web/test/fake-app.mjs";
import { startHarness } from "../../web/test/harness.mjs";

const SCENES = fileURLToPath(new URL("./scenes/", import.meta.url));
const ASSETS = fileURLToPath(new URL("./assets/", import.meta.url));

export const WINDOW = { width: 1440, height: 900 };

const GREY = "#868e96";

/**
 * `select`: the box the user drags, in scene coordinates. `request`: what they ask.
 * `photo`: a public-domain picture pasted into the note.
 */
export const DEMOS = {
    astronomy: {
        noteName: "How long is a day",
        project: "Astronomy 101",
        otherNotes: ["Kepler's laws", "Moon phases", "Telescope log", "Midterm review"],
        request: "Turn this into a table and a bar chart",
        select: { from: [252, 434], to: [636, 590] },
        photo: { file: "saturn-nasa-public-domain.jpg", x: 272, y: 196, width: 380, height: 184 },
        elements: [
            { type: "text", id: "title", x: 270, y: 96, text: "How long is a day?", fontSize: 36 },
            { type: "text", id: "subtitle", x: 272, y: 148, text: "Astronomy 101 - rotation periods", fontSize: 20, strokeColor: GREY },
            { type: "text", id: "caption", x: 272, y: 392, text: "Saturn, seen by Cassini (NASA)", fontSize: 16, strokeColor: GREY },
            {
                type: "text",
                id: "data",
                x: 272,
                y: 452,
                text: "one full spin, in hours\nJupiter 9.9     Saturn 10.7\nNeptune 16.1    Uranus 17.2\nEarth 24.0      Mars 24.6",
                fontSize: 24,
            },
            {
                type: "rectangle",
                id: "idea",
                x: 700,
                y: 200,
                width: 300,
                height: 130,
                backgroundColor: "#fff3bf",
                strokeColor: "#f08c00",
                label: { text: "Idea: the giant planets\nspin the fastest. Why?", fontSize: 20 },
            },
        ],
    },
    computing: {
        noteName: "A short history of computing",
        project: "History of science",
        otherNotes: ["The printing press", "Navigation and clocks", "Reading list"],
        request: "Make this a timeline",
        select: { from: [520, 196], to: [1040, 400] },
        photo: { file: "ada-lovelace-chalon-public-domain.jpg", x: 272, y: 196, width: 200, height: 287 },
        elements: [
            { type: "text", id: "title", x: 270, y: 96, text: "A short history of computing", fontSize: 36 },
            { type: "text", id: "subtitle", x: 272, y: 148, text: "History of science - week 9", fontSize: 20, strokeColor: GREY },
            { type: "text", id: "caption", x: 272, y: 494, text: "Ada Lovelace, about 1840", fontSize: 16, strokeColor: GREY },
            {
                type: "text",
                id: "events",
                x: 540,
                y: 214,
                text: "1837  Babbage designs the Analytical Engine\n1843  Lovelace publishes the first program\n1936  Turing describes a universal machine\n1945  ENIAC is built\n1969  ARPANET sends its first message\n1989  Berners-Lee proposes the Web",
                fontSize: 22,
            },
        ],
    },
    architecture: {
        noteName: "Photo app - architecture",
        project: "Side project",
        otherNotes: ["Launch checklist", "API sketch", "Pricing ideas"],
        request: "Draw this as an architecture diagram",
        select: { from: [252, 196], to: [760, 440] },
        elements: [
            { type: "text", id: "title", x: 270, y: 96, text: "Photo app - how it fits together", fontSize: 36 },
            { type: "text", id: "subtitle", x: 272, y: 148, text: "Side project - backend notes", fontSize: 20, strokeColor: GREY },
            {
                type: "text",
                id: "parts",
                x: 272,
                y: 214,
                text: "mobile app  ->  API server\nAPI server  ->  Postgres (users, posts)\nAPI server  ->  job queue\njob queue  ->  image workers\nimage workers  ->  object storage\nCDN serves photos from object storage",
                fontSize: 22,
            },
        ],
    },
    learning: {
        noteName: "Machine learning - overview",
        project: "ML course",
        otherNotes: ["Linear regression", "Gradient descent", "Exam topics"],
        request: "Make a mind map",
        select: { from: [252, 196], to: [820, 400] },
        elements: [
            { type: "text", id: "title", x: 270, y: 96, text: "Machine learning - the big picture", fontSize: 36 },
            { type: "text", id: "subtitle", x: 272, y: 148, text: "ML course - lecture 1", fontSize: 20, strokeColor: GREY },
            {
                type: "text",
                id: "kinds",
                x: 272,
                y: 214,
                text: "supervised: classification, regression\nunsupervised: clustering, dimensionality reduction\nreinforcement: agent, environment, reward",
                fontSize: 22,
            },
        ],
    },
    algebra: {
        noteName: "Algebra homework",
        project: "Math",
        otherNotes: ["Quadratics", "Word problems", "Formula sheet"],
        request: "Where did I go wrong? Explain step by step",
        select: { from: [252, 196], to: [640, 400] },
        elements: [
            { type: "text", id: "title", x: 270, y: 96, text: "Homework 4 - question 3", fontSize: 36 },
            { type: "text", id: "subtitle", x: 272, y: 148, text: "Solve for x", fontSize: 20, strokeColor: GREY },
            {
                type: "text",
                id: "work",
                x: 272,
                y: 214,
                text: "2(x + 3) = 14\n2x + 3 = 14\n2x = 11\nx = 5.5   ??",
                fontSize: 28,
            },
        ],
    },
};

/** The scene of a demo's note, as the app saves it. Built on the first call, read from its file after that. */
export async function sceneOf(name) {
    const path = `${SCENES}${name}.json`;
    try {
        return JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
    }

    const scene = await buildScene(DEMOS[name]);
    await writeFile(path, JSON.stringify(scene));
    return scene;
}

async function buildScene(demo) {
    const h = await startHarness({ viewport: WINDOW, inject: true });
    const answer = await callAsApp(h, "add_elements", { elements: demo.elements });
    if (!answer.ok) {
        throw new Error(`add_elements failed: ${answer.error}`);
    }

    const saved = await h.call("get_scene_json");
    await h.close();
    const scene = JSON.parse(saved.result.json);
    if (!demo.photo) {
        return scene;
    }

    // The photo is pasted into the note: an image element plus its file, as Excalidraw stores it
    const bytes = await readFile(`${ASSETS}${demo.photo.file}`);
    scene.files = {
        photo: {
            id: "photo",
            mimeType: "image/jpeg",
            dataURL: `data:image/jpeg;base64,${bytes.toString("base64")}`,
            created: 1,
        },
    };
    const template = scene.elements.find((element) => element.type === "text");
    scene.elements.push({
        ...template,
        type: "image",
        id: "photo",
        x: demo.photo.x,
        y: demo.photo.y,
        width: demo.photo.width,
        height: demo.photo.height,
        strokeColor: "transparent",
        backgroundColor: "transparent",
        roundness: { type: 3 },
        boundElements: null,
        status: "saved",
        fileId: "photo",
        scale: [1, 1],
        crop: null,
        index: null,
    });
    return scene;
}

/** The session the app would hand the page for this note: the scene, the light theme and the sidebar's list. */
export function sessionOf(name, scene, theme = "light") {
    const demo = DEMOS[name];
    const folder = `/Users/ada/Documents/${demo.project}`;
    const rows = [demo.noteName, ...demo.otherNotes].map((noteName, i) => ({
        name: noteName,
        path: `${folder}/${noteName}`,
        location: `~/Documents/${demo.project}`,
        editedAt: new Date().setHours(10, 24, 0, 0) - i * 26 * 3600 * 1000,
    }));
    return {
        scene,
        theme,
        dirty: false,
        shellState: {
            note: { name: rows[0].name, path: rows[0].path, location: rows[0].location },
            recentNotes: rows,
            project: { name: demo.project, path: folder, notes: rows },
            claudeCode: { state: "found", path: "/Users/ada/.local/bin/claude" },
        },
    };
}

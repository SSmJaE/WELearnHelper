import dotenv from "dotenv";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { defineConfig } from "vite";
import monkey, { cdn } from "vite-plugin-monkey";

import react from "@vitejs/plugin-react";

import metadata from "../metadata.json";
import { commonConfig } from "./vite.common";
import visualizer from "rollup-plugin-visualizer";
import { backendDefines, apiHostname, apiServer, backendMetadataPlugin } from './backend';

dotenv.config(); // load env vars from .env

// console.log(process.env);

const project = metadata.projects[process.env.COMPILE_PLATFORM as "welearn" | "tsinghua"];
const usage = process.env.WELEARN_TELEMETRY === '1' && process.env.COMPILE_PLATFORM === 'welearn';
const moduleTrust = usage && process.env.WELEARN_TELEMETRY_MODULE === '1'
    ? createRequire(import.meta.url)(resolve(__dirname, '../scripts/telemetry-module.cjs'))
        .buildTrust(apiServer, process.env.WELEARN_TELEMETRY_PUBLIC_KEY)
    : '';

// https://vitejs.dev/config/
export default defineConfig({
    ...commonConfig,
    // Keep the distributed script readable on Greasy Fork.
    build: {
        outDir: process.env.WELEARN_OUT_DIR || 'dist', minify: false, cssMinify: false,
        // The extension bridge and its lodash global lookup do not belong in the GM realm.
        rollupOptions: { treeshake: {
            moduleSideEffects: id => !id.replace(/\\/g, '/').endsWith('/src/utils/polyfill/extension/inject.ts'),
        } },
    },
    define: {
        ...backendDefines,
        'process.env.WELEARN_TELEMETRY_TRUST': JSON.stringify(moduleTrust),
        "process.env.COMPILE_PLATFORM": JSON.stringify(process.env.COMPILE_PLATFORM),
        "process.env.CRX": false,
    },
    plugins: [
        backendMetadataPlugin(),
        react(),
        monkey({
            entry: "src/index.tsx",
            userscript: {
                name: project.name,
                icon: "https://vitejs.dev/logo.svg",
                namespace: project.namespace,
                match: [...project.matches],
                description: project.description,
                antifeature: usage ? [{
                    // This plugin version concatenates the type and description verbatim.
                    type: 'tracking', description: ' 统计助手功能使用与故障，含随机安装标识、客户端、课程和单元编号。',
                }] : [],
                connect: [apiHostname],
                homepage: metadata.homepage,
                "run-at": "document-end",
                version: project.version,
            },
            server: { mountGmApi: true },
            build: {
                externalGlobals: {
                    react: cdn.jsdelivr("React", "umd/react.production.min.js"),
                    "react-dom": cdn.jsdelivr("ReactDOM", "umd/react-dom.production.min.js"),
                },
                fileName: `WELearnHelper${metadata.projects.welearn.version}.user.js`,
            },
        }),
        // visualizer(),
    ],
});

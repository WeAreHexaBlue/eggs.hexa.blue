import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
    probeStreamInfoFromPath,
    runMediaCommand,
    supportedMediaExt,
    wrapAudioFileToMp4
} from "./media-ffmpeg";
import {
    audioWrapperSourceFilename,
    eggAudioLinkFilename,
    isAudioFilename,
    isAudioUrl,
    parseEggAudioLinkId,
    playableMediaFilename,
    readMediaFile,
    resolveExistingMediaPath
} from "./media-files";
import { isPrivateOrReservedIp } from "./media-ip";

describe("media file resolution", () => {
    it("reads existing paths directly and falls back to MEDIA_PATH for legacy paths", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "seggs-media-test-"));
        const mediaDir = path.join(root, "media");
        const directDir = path.join(root, "direct");
        const prevMediaPath = process.env.MEDIA_PATH;

        try {
            await mkdir(mediaDir, { recursive: true });
            await mkdir(directDir, { recursive: true });

            const directPath = path.join(directDir, "direct.webp");
            await writeFile(directPath, Buffer.from("direct-bytes"));

            const migratedFile = path.join(mediaDir, "1234567890.webp");
            await writeFile(migratedFile, Buffer.from("migrated-bytes"));

            process.env.MEDIA_PATH = mediaDir;

            assert.equal(resolveExistingMediaPath(directPath), directPath);
            assert.deepEqual(await readMediaFile(directPath), Buffer.from("direct-bytes"));

            const legacyPath = "/old/bot/media/1234567890.webp";
            assert.equal(resolveExistingMediaPath(legacyPath), migratedFile);
            assert.deepEqual(await readMediaFile(legacyPath), Buffer.from("migrated-bytes"));

            assert.equal(resolveExistingMediaPath("/old/bot/media/missing.webp"), null);
            assert.equal(await readMediaFile("/old/bot/media/missing.webp"), null);
        } finally {
            if (prevMediaPath === undefined) {
                delete process.env.MEDIA_PATH;
            } else {
                process.env.MEDIA_PATH = prevMediaPath;
            }
            await rm(root, { recursive: true, force: true });
        }
    });

    it("resolves playable media filenames for uploaded files and audio URLs", () => {
        assert.equal(isAudioFilename("track.mp3"), true);
        assert.equal(isAudioFilename("clip.mp4"), false);
        assert.equal(isAudioUrl("https://cdn.example.com/sound.ogg?dl=1"), true);
        assert.equal(isAudioUrl("https://youtube.com/watch?v=123"), false);

        assert.equal(audioWrapperSourceFilename("legacy.mp3.mp4"), "legacy.mp3");
        assert.equal(audioWrapperSourceFilename("normal.mp4"), null);

        assert.equal(eggAudioLinkFilename(77), "egg-77-audio.mp4");
        assert.equal(parseEggAudioLinkId("egg-77-audio.mp4"), 77);
        assert.equal(parseEggAudioLinkId("egg-0-audio.mp4"), null);

        assert.equal(playableMediaFilename("/media/song.mp3", null, 1), "song.mp3.mp4");
        assert.equal(playableMediaFilename("/media/pic.webp", null, 1), "pic.webp");
        assert.equal(
            playableMediaFilename(null, "https://example.com/voice.ogg", 55),
            "egg-55-audio.mp4"
        );
        assert.equal(playableMediaFilename(null, "https://youtube.com/watch?v=abc", 55), null);
    });
});

describe("audio to mp4 wrapping via ffmpeg", () => {
    it("wraps plain audio into an H.264 yuv420p AAC MP4 with static waveform cover", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "seggs-ffmpeg-wave-"));
        try {
            const mp3Path = path.join(root, "sine.mp3");
            const outMp4 = path.join(root, "sine.mp3.mp4");

            const gen = await runMediaCommand("ffmpeg", [
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1.2",
                "-c:a",
                "libmp3lame",
                mp3Path
            ]);
            assert.equal(gen.code, 0);

            const ok = await wrapAudioFileToMp4(mp3Path, outMp4);
            assert.equal(ok, true);
            assert.equal(existsSync(outMp4), true);

            const streams = await probeStreamInfoFromPath(outMp4);
            const video = streams.find((s) => s.codec_type === "video");
            const audio = streams.find((s) => s.codec_type === "audio");

            assert.ok(video);
            assert.equal(video.codec_name, "h264");
            assert.equal(video.pix_fmt, "yuv420p");
            assert.equal((video.width ?? 0) % 2, 0);
            assert.equal((video.height ?? 0) % 2, 0);

            assert.ok(audio);
            assert.equal(audio.codec_name, "aac");
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it("uses embedded attached_pic cover art with even dimensions and supports sub-second SFX", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "seggs-ffmpeg-art-"));
        try {
            const coverPng = path.join(root, "art.png");
            const artMp3 = path.join(root, "with-art.mp3");
            const outMp4 = path.join(root, "with-art.mp4");

            // Odd input dimensions (301x201) verify padding produces even H.264 dimensions
            const genCover = await runMediaCommand("ffmpeg", [
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=#ff5500:s=301x201:d=0.1",
                "-frames:v",
                "1",
                coverPng
            ]);
            assert.equal(genCover.code, 0);

            const gen = await runMediaCommand("ffmpeg", [
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=520:duration=0.2",
                "-i",
                coverPng,
                "-map",
                "0:a:0",
                "-map",
                "1:v:0",
                "-c:a",
                "libmp3lame",
                "-c:v",
                "mjpeg",
                "-disposition:v:0",
                "attached_pic",
                "-id3v2_version",
                "3",
                artMp3
            ]);
            assert.equal(gen.code, 0);

            const inStreams = await probeStreamInfoFromPath(artMp3);
            assert.equal(supportedMediaExt("with-art.mp3", "audio", inStreams), "mp3");

            const ok = await wrapAudioFileToMp4(artMp3, outMp4, inStreams);
            assert.equal(ok, true);

            const streams = await probeStreamInfoFromPath(outMp4);
            const video = streams.find((s) => s.codec_type === "video");
            const audio = streams.find((s) => s.codec_type === "audio");

            assert.ok(video);
            assert.equal(video.codec_name, "h264");
            assert.equal(video.pix_fmt, "yuv420p");
            assert.equal((video.width ?? 0) % 2, 0);
            assert.equal((video.height ?? 0) % 2, 0);
            assert.equal(video.width, 302);
            assert.equal(video.height, 202);

            assert.ok(audio);
            assert.equal(audio.codec_name, "aac");
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});

describe("SSRF IP validation", () => {
    it("blocks private, loopback, link-local, hex IPv4-mapped, NAT64, Teredo, 6to4, ULA, and multicast IPs", () => {
        const blocked = [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.169.254",
            "::ffff:7f00:1",
            "::ffff:a9fe:a9fe",
            "0:0:0:0:0:ffff:7f00:1",
            "::ffff:0a00:0001",
            "64:ff9b::1",
            "100::1",
            "2001:0000::1",
            "2001:db8::1",
            "2002:7f00:1::1",
            "fc00::1",
            "fd12::1",
            "fe80::1",
            "ff02::1"
        ];
        for (const ip of blocked) {
            assert.equal(isPrivateOrReservedIp(ip), true, `Expected ${ip} to be blocked`);
        }

        assert.equal(isPrivateOrReservedIp("2606:4700:4700::1111"), false);
        assert.equal(isPrivateOrReservedIp("1.1.1.1"), false);
    });
});

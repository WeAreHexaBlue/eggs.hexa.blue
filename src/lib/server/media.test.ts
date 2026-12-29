import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
    detectMediaFormat,
    MediaStorageError,
    probeStreamInfoFromPath,
    processAttachmentToDir,
    runMediaCommand,
    supportedMediaExt,
    UnsupportedMediaError,
    wrapAudioFileToMp4
} from "./media-ffmpeg";
import { reroute } from "../../hooks";
import {
    audioWrapperSourceFilename,
    eggAudioLinkFilename,
    getContentType,
    isAudioFilename,
    isAudioUrl,
    parseEggAudioLinkId,
    playableMediaFilename,
    readMediaFile,
    resolveExistingMediaPath,
    shouldScanMediaForCsam
} from "./media-files";
import { isPrivateOrReservedIp } from "./media-ip";

describe("media file resolution", () => {
    it("resolves files strictly inside MEDIA_PATH and rejects paths outside it", async () => {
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

            // Arbitrary absolute paths outside MEDIA_PATH must be rejected.
            assert.equal(resolveExistingMediaPath(directPath), null);
            assert.equal(await readMediaFile(directPath), null);

            // Legacy paths pointing at filenames inside MEDIA_PATH still resolve safely.
            const legacyPath = "/old/bot/media/1234567890.webp";
            assert.equal(resolveExistingMediaPath(legacyPath), migratedFile);
            assert.deepEqual(await readMediaFile(legacyPath), Buffer.from("migrated-bytes"));

            assert.equal(resolveExistingMediaPath("/old/bot/media/missing.webp"), null);
            assert.equal(await readMediaFile("/old/bot/media/missing.webp"), null);
            // Relative filenames must not resolve against CWD
            assert.equal(resolveExistingMediaPath("package.json", mediaDir), null);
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
            "192.88.99.1",
            "::ffff:7f00:1",
            "::ffff:a9fe:a9fe",
            "0:0:0:0:0:ffff:7f00:1",
            "::ffff:0a00:0001",
            "64:ff9b::1",
            "100::1",
            "2001:0000::1",
            "2001:2::1",
            "2001:10::1",
            "2001:20::1",
            "2001:db8::1",
            "2002:7f00:1::1",
            "fc00::1",
            "fd12::1",
            "fe80::1",
            "fec0::1",
            "ff02::1"
        ];
        for (const ip of blocked) {
            assert.equal(isPrivateOrReservedIp(ip), true, `Expected ${ip} to be blocked`);
        }

        assert.equal(isPrivateOrReservedIp("2606:4700:4700::1111"), false);
        assert.equal(isPrivateOrReservedIp("1.1.1.1"), false);
    });
});

describe("media magic-byte detection", () => {
    it("accepts valid image, video, and audio headers", () => {
        assert.deepEqual(
            detectMediaFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
            { contentType: "image", ext: ".png", mime: "image/png" }
        );
        assert.deepEqual(detectMediaFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), {
            contentType: "image",
            ext: ".jpg",
            mime: "image/jpeg"
        });
        assert.deepEqual(detectMediaFormat(Buffer.from("GIF89a\x01\x00")), {
            contentType: "image",
            ext: ".gif",
            mime: "image/gif"
        });
        assert.deepEqual(detectMediaFormat(Buffer.from("RIFF\x00\x00\x00\x00WEBP")), {
            contentType: "image",
            ext: ".webp",
            mime: "image/webp"
        });
        assert.deepEqual(detectMediaFormat(Buffer.from("RIFF\x00\x00\x00\x00WAVE")), {
            contentType: "audio",
            ext: ".wav",
            mime: "audio/wav"
        });
        assert.deepEqual(detectMediaFormat(Buffer.from("OggS\x00\x00\x00\x00\x00\x00")), {
            contentType: "audio",
            ext: ".ogg",
            mime: "audio/ogg"
        });
        assert.deepEqual(
            detectMediaFormat(
                Buffer.concat([Buffer.from("OggS\x00\x00\x00\x00"), Buffer.from("OpusHead")])
            ),
            { contentType: "audio", ext: ".opus", mime: "audio/opus" }
        );
        assert.deepEqual(detectMediaFormat(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), {
            contentType: "video",
            ext: ".webm",
            mime: "video/webm"
        });
        assert.deepEqual(detectMediaFormat(Buffer.from("\x00\x00\x00\x18ftypisom")), {
            contentType: "video",
            ext: ".mp4",
            mime: "video/mp4"
        });
        assert.deepEqual(detectMediaFormat(Buffer.from("\x00\x00\x00\x18ftypM4A ")), {
            contentType: "audio",
            ext: ".m4a",
            mime: "audio/mp4"
        });
        assert.deepEqual(detectMediaFormat(Buffer.from("ID3\x03\x00\x00")), {
            contentType: "audio",
            ext: ".mp3",
            mime: "audio/mpeg"
        });
        assert.deepEqual(detectMediaFormat(Buffer.from([0xff, 0xfb, 0x90, 0x00])), {
            contentType: "audio",
            ext: ".mp3",
            mime: "audio/mpeg"
        });
    });

    it("rejects SVG, XML, playlists, ffconcat, HTML, unknown ftyp brands, and garbage", () => {
        const rejected = [
            Buffer.alloc(0),
            Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
            Buffer.from("  <?xml version='1.0'?><svg/>"),
            Buffer.from("#EXTM3U\nhttps://evil.example/seg.ts"),
            Buffer.from("ffconcat version 1.0\nfile /etc/passwd"),
            Buffer.from("<!DOCTYPE html><html></html>"),
            Buffer.from("\x00\x00\x00\x18ftypheic"),
            Buffer.from("not a media file at all")
        ];
        for (const buf of rejected) {
            assert.equal(detectMediaFormat(buf), null);
        }
    });
});

describe("hooks reroute API localization guard", () => {
    it("does not delocalize /it/api/* requests while still delocalizing pages", () => {
        assert.equal(
            reroute({
                url: new URL("https://eggs.hexa.blue/it/api/v1/daily/claim"),
                fetch: globalThis.fetch
            }),
            "/it/api/v1/daily/claim"
        );
        assert.equal(
            reroute({
                url: new URL("https://eggs.hexa.blue/api/v1/daily/claim"),
                fetch: globalThis.fetch
            }),
            "/api/v1/daily/claim"
        );
        assert.equal(
            reroute({
                url: new URL("https://eggs.hexa.blue/it/eggs"),
                fetch: globalThis.fetch
            }),
            "/eggs"
        );
    });
});

describe("MIME allowlist and CSAM scan requirement", () => {
    it("rejects SVG MIMEs and accepts allowlisted media types", () => {
        assert.equal(getContentType("evil.svg", "image/svg+xml"), null);
        assert.equal(getContentType("x.bin", "image/svg+xml"), null);
        assert.equal(getContentType("x.bin", "image/png"), "image");
        assert.equal(getContentType("clip.mp4", "video/mp4"), "video");
        assert.equal(getContentType("track.mp3", "audio/mpeg"), "audio");
    });

    it("flags images and videos for CSAM scanning regardless of misleading extensions", () => {
        assert.equal(shouldScanMediaForCsam("x.bin", "image/png"), true);
        assert.equal(shouldScanMediaForCsam("x.mp3", null, "image"), true);
        assert.equal(shouldScanMediaForCsam("x.php", null, "video"), true);
        assert.equal(shouldScanMediaForCsam("song.mp3", "audio/mpeg"), false);
    });
});

describe("processAttachmentToDir", () => {
    it("converts valid PNG bytes with misleading filename to webp and rejects SVG masquerading as PNG", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "seggs-proc-test-"));
        const mediaDir = path.join(root, "media");
        const pngPath = path.join(root, "tiny.png");

        try {
            const gen = await runMediaCommand("ffmpeg", [
                "-nostdin",
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=#336699:s=16x16:d=0.1",
                "-frames:v",
                "1",
                pngPath
            ]);
            assert.equal(gen.code, 0);

            const pngBytes = await readFile(pngPath);
            const processed = await processAttachmentToDir(
                pngBytes,
                "x.bin",
                "image/png",
                mediaDir
            );
            assert.ok(processed);
            assert.equal(processed.contentType, "image");
            assert.equal(processed.detectedExt, ".png");
            assert.equal(processed.detectedMime, "image/png");
            assert.ok(processed.attachHash.length > 0);
            assert.equal(path.extname(processed.attachPath), ".webp");
            assert.equal(path.dirname(processed.attachPath), mediaDir);
            assert.equal(existsSync(processed.attachPath), true);

            const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
            await assert.rejects(
                () => processAttachmentToDir(svgBytes, "evil.png", "image/png", mediaDir),
                UnsupportedMediaError
            );
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it("throws MediaStorageError when writing to an existing read-only media directory", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "seggs-proc-ro-"));
        const mediaDir = path.join(root, "media");
        const pngPath = path.join(root, "tiny.png");

        try {
            await mkdir(mediaDir, { recursive: true });
            const gen = await runMediaCommand("ffmpeg", [
                "-nostdin",
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=#336699:s=16x16:d=0.1",
                "-frames:v",
                "1",
                pngPath
            ]);
            assert.equal(gen.code, 0);

            const pngBytes = await readFile(pngPath);
            await chmod(mediaDir, 0o555);
            await assert.rejects(
                () => processAttachmentToDir(pngBytes, "tiny.png", "image/png", mediaDir),
                MediaStorageError
            );
        } finally {
            await chmod(mediaDir, 0o755).catch(() => {});
            await rm(root, { recursive: true, force: true });
        }
    });
});

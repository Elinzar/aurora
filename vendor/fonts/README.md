# vendor/fonts — the typefaces, shipped in the artifact

The instrument declares four roles and used to resolve them against **whatever the host machine
happens to have installed**. On the reference box that meant `--font-mono` silently resolved to
Noto Sans Mono (there is no Fira Sans Mono anywhere on a stock Linux) — and `--font-voice`, a
serif that existed only for the agent's speech, fell all the way through to **Noto Sans**.

That second one was not only a self-containment bug but a design mistake, and it was measured as
one: the agent's panel was the only serif in the product and the user's own questions were set in
mono, so the whole chat read as a different application pasted into the side of this one. It is
gone. Two families now, split by a rule instead of by taste:

- **Aurora Sans** sets everything a person reads as language — interface, prose, the agent's
  speech, the note beside a halo.
- **Noto Sans Mono** sets everything a machine produced — figures, labels, eyebrows, the tool log.

These seven files make the typography part of the product instead of part of the environment.
Seven faces, **152 KB**, no request leaves the app.

## What is here

| File | Family | Source file | Source version |
|---|---|---|---|
| `aurora-sans-{200,300,400,500,600}.woff2` | Aurora Sans | `FiraSans-{UltraLight,Light,Book,Medium,SemiBold}.ttf` | 4.301 |
| `noto-sans-mono-{400,700}.woff2` | Noto Sans Mono | `NotoSansMono-{Regular,Bold}.ttf` | 2.014 |

`BitstreamVera-LICENSE.txt` stays as the record of what the subsets were cut from, even though
the serif itself no longer ships.

## Why "Aurora Sans" and not "Fira Sans"

Fira is licensed under the SIL Open Font License 1.1 **with the Reserved Font Name "Fira"**
(`name` ID 0 of the source files: *"with Reserved Font Name 'Fira'"*). Condition 3 of the OFL
forbids a **Modified Version** from using the reserved name, and a subset is a modified version.
So the family is renamed to `Aurora Sans`.

Only the name table changed. The outlines, metrics, hinting-independent geometry and the
`kern`/`liga`/`calt`/`tnum` features are byte-for-byte the same design, so the rendering is
identical to the fonts these were subset from — renaming is what keeps the redistribution legal
without changing a single pixel of the layout.

Noto Sans Mono is redistributed under its own name: it declares no reserved font name, exactly
like the subset it was cut from.

## How the subsets were produced

Reproducible from the same source faces, with `fonttools` 4.65:

```sh
pyftsubset <source>.ttf \
  --unicodes="U+0000-00FF,U+0131,U+0152-0153,U+02C6-02DC,U+2000-206F,U+2070-209F,U+20A0-20CF,U+2113,U+2122,U+2190-21FF,U+2202,U+2206,U+220F,U+2212,U+2215,U+FEFF,U+FFFD" \
  --layout-features="kern,liga,calt,tnum,lnum,onum" \
  --no-hinting --desubroutinize --output-file=<stage>.ttf
# then: rewrite name IDs 1/2/3/4/6/16/17, save, woff2_compress
```

The codepoint set is Latin-1 plus Latin Extended-A's loan characters, the General and Supplemental
Punctuation blocks, currency, the arrows and the mathematical operators the instrument actually
draws (`−`, `×`, `·`, `‹`, `›`, `→`, `≈`, `≤`). Everything outside it is left to the browser's
normal font cascade, which is how a web app is supposed to behave: the design never *depends* on a
host font, and an unexpected glyph still renders somewhere.

## Licenses

- `OFL.txt` — SIL Open Font License 1.1, verbatim from <https://openfontlicense.org/documents/OFL.txt>.
  Covers the Aurora Sans (Fira) and Noto Sans Mono subsets.
- `BitstreamVera-LICENSE.txt` — the Bitstream Vera license, extracted verbatim from `name` ID 13
  of `VeraSe.ttf`, which is the authoritative copy that ships inside the font. Kept as the record
  of the source the subsets were cut from; no serif ships any more.

Both notices travel with the fonts in the artifact. `deno task build` embeds this whole directory
through `--include vendor`, so a distributed binary carries the licenses with the files.

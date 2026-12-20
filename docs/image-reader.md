# Inspect original image pixels

Start the local server with `doodle serve --project DIR --search --images`. Add `--records` to allow a browser session. Leave out `--images` to keep the pixel reader off. A source page advertises `imageReader: true` only when enabled.

This option permits the owner and tabs with library or canvas approval to read every active supported image, including older versions. A cropped response does not restrict a client's access to the rest of the picture. The original, filenames and visible details can identify a person or location. Do not treat this view as a redacted export.

## Request a version

Send a JSON POST to `/api/v1/image` with the same authorization as [a library read](serve.md#allow-a-tab-to-search-the-library). Use the project ID and the source ID, version ID and digest from [a source page](search.md#list-imported-originals). Map `sourceId` to `id`.

```json
{"version":1,"projectId":"north","id":"photo","versionId":"v1","sha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","x":2,"y":1,"width":2,"height":1}
```

Omit all four rectangle fields for the entire image. Coordinates start at zero at the top left of the **stored raster**. X increases to the right and Y increases down. A width of 2 at X 2 includes columns 2 and 3. The server rejects a partial rectangle, zero extent or any pixel outside the image. Keep the returned locator to request the same region again.

## Interpret pixels

The reader `doodle.rgba8.stored.v1` uses the Go PNG and JPEG decoders. It checks the original digest and image dimensions before decoding. It does not apply EXIF rotation, mirroring or an embedded color profile. A camera viewer can show the same image in a different orientation. Original bytes stay in the project.

The reply includes the resolved `locator`, `originalWidth`, `originalHeight`, `format`, `reader`, display name `origin` and `capturedAt`. Decode `rgba` from standard base64. It contains four bytes per selected pixel in row order, red first, with straight alpha and no row padding. Fully transparent pixels have zero RGB. Check `pixelSha256` against these decoded bytes. The locator digest covers the original file. The response omits embedded metadata.

The limits are 8 MiB of input, 8,192 pixels per axis and 4,194,304 pixels in the original, even for small crops. Animated PNGs are unsupported. One image response can be active per server. A busy reader returns HTTP 429. A disabled reader or unavailable source returns 404, invalid fields 400, an unsupported or damaged format 415 and an invalid rectangle 422. No fallback version is used.

## Use a headless client

Start with `--headless --search --images` and supply one image locator on standard input. The default reply contains the pixels and their source reference. The following example uses jq and the first listed version. Check that the selected entry is the intended image.

```sh
doodle sources "$OWNER" "$PROJECT" --limit 1 |
  jq '.projectId as $projectId | .items[0] | {version:1,$projectId,id:.sourceId,versionId,sha256}' > image.json
doodle image "$OWNER" < image.json > pixels.json
jq '. + {x:2,y:1,width:2,height:1}' image.json |
  doodle image "$OWNER" --png > detail.png
```

With `--png`, the CLI writes a new PNG containing only the selected pixels. Save the reference separately. The PNG has no embedded source metadata or locator and cannot prove which delivery it came from. Protect the file and JSON like other project material. Always check the exit code before using redirected output.

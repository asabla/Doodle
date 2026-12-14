# North Sound

Use this fictional investigation to test imports, search, source references and automation offline. It needs Git and the repository's Node version. It does not need npm packages, media tools or the Doodle server.

From the repository root, choose a new output directory outside the checkout.

```sh
node testdata/north-sound/build.mjs ../north-sound
node testdata/north-sound/build.mjs ../north-sound-large 2000 17
make corpus
```

The optional arguments are the number of questions (1 to 2000, default 512) and an unsigned 32-bit seed (default 42). Each JSON line asks whether a recording interval overlaps a cue. The generator refuses to overwrite an existing directory. Use the same arguments to reproduce a case.

## Origins and reuse

These files were created for Doodle. All names, measurements, code and events are synthetic. The clock page is a raster simulation of a scan. The image is a two-color drawing. The recordings contain a generated tone and a rectangle on a black background. There is no field recording or third-party research data.

You may copy, modify and redistribute the synthetic fixture data for development, tests and demonstrations. Keep this origin statement with copies and identify changed data. These terms apply only to the fixture data.

The generator copies the original media byte for byte to avoid differences between encoders. Treat `archive-H07.csv` as a second delivery of the H07 table. Preserve both origins. Keep `malformed.csv` separate for failure tests. Its two data rows have too few and too many fields. The local `monitor` repository contains the clock conversion before and after a rename. Read its history without executing the imported code.

## Check the references

Before reading `expected.json`, work from the originals in `inputs`. Record the ship time, apply the correction written on the scan and find each station's maximum by hand. Check whether the repeated quotation identifies a speaker or a time. Decide what the observations can establish about the cause of the sound.

Use one-based text lines and pages. Image coordinates start at the upper left and specify x, y, width and height in pixels. All intervals include the start and exclude the end. Count samples and frames from zero. The audio has 8000 samples per second and the video has eight frames per second. Both start on the station clock specified in `calibration.json`.

Compare your answers with the checked-in references. The ship entry at 08:40 corresponds to the H07 peak at 08:42 UTC. Coincidence alone cannot identify the cause. The untimed note has no attribution.

The generated `manifest.json` records output hashes and Git revisions. The independent `expected.json` applies to the default build. Changing the seed or count affects only the question file and its hash. Review the originals before updating any reference. Never regenerate expected answers as part of the build.

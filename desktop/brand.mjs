import { readFileSync, writeFileSync } from "node:fs";
import { NtExecutable, NtExecutableResource, Data, Resource } from "resedit";

const [file, icon, version, number] = process.argv.slice(2);
// The packaged app is unsigned. The caller verifies the official runtime ZIP first.
const exe = NtExecutable.from(readFileSync(file), {ignoreCert:true});
const res = NtExecutableResource.from(exe);
const group = Resource.IconGroupEntry.fromEntries(res.entries)[0];
Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang,
  Data.IconFile.from(readFileSync(icon)).icons.map(item => item.data));
const info = Resource.VersionInfo.fromEntries(res.entries)[0];
if (!/^\d+\.\d+\.\d+\.\d+$/.test(number)) throw Error("Missing Windows build number");
info.setFileVersion(number, 1033);
info.setProductVersion(number, 1033);
info.setStringValues({lang:1033, codepage:1200}, {
  CompanyName:"Atlas Dashboard contributors", ProductName:"Atlas Dashboard",
  FileDescription:"Atlas Dashboard", OriginalFilename:"Atlas Dashboard.exe",
  InternalName:"Atlas Dashboard", ProductVersion:version, FileVersion:version,
  LegalCopyright:"Atlas Dashboard contributors and Electron contributors",
});
info.outputToResourceEntries(res.entries);
res.outputResource(exe);
writeFileSync(file, Buffer.from(exe.generate()));

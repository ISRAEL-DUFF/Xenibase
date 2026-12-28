import { expect, test } from "vitest";
import { testRequest } from "./StorageTargets";

test("Test only sends nothing the server's test refuses", () => {
  const form = {
    name: "files",
    endpoint: "https://s3.example.com",
    region: "auto",
    bucket: "files",
    prefix: "xenibase",
    access_key: "k",
    secret_key: "s",
    path_style: false,
    is_default: false,
  };
  const { name: _name, is_default: _isDefault, ...bucket } = form;
  expect(testRequest(form)).toStrictEqual({ ...bucket, target_id: undefined });
  expect(testRequest(form, "t1").target_id).toBe("t1");
});

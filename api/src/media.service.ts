import { Injectable, NotFoundException } from "@nestjs/common";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { Database, Conn } from "./db";
import { Actor } from "./access.service";
import { fail, text } from "./validation";
@Injectable()
export class MediaService {
  constructor(private db: Database) {}
  async decode(data: any) {
    const encoded = text(data, "фотографија", 20, 7500000).replace(
      /^data:image\/(?:jpeg|png|webp);base64,/,
      "",
    );
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) fail("Невалидна фотографија.");
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > 5 * 1024 * 1024)
      fail("Фотографијата може да биде до 5 MB.");
    try {
      const source = sharp(bytes, {
          limitInputPixels: 24000000,
          failOn: "error",
        }),
        meta = await source.metadata();
      if (
        !["jpeg", "png", "webp"].includes(meta.format || "") ||
        (meta.pages || 1) > 1
      )
        fail("Изберете една JPG, PNG или WebP фотографија.");
      return await source
        .rotate()
        .resize({
          width: 1600,
          height: 1600,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 85 })
        .toBuffer();
    } catch {
      fail("Фотографијата е невалидна, анимирана или премногу голема.");
    }
  }
  async save(a: Actor, data: any, c?: Conn) {
    const body = await this.decode(data),
      id = randomUUID();
    if (c)
      await c.query("INSERT INTO media VALUES($1,$2,'image/webp',$3,now())", [
        id,
        body,
        a.id,
      ]);
    else
      await this.db.query(
        "INSERT INTO media VALUES($1,$2,'image/webp',$3,now())",
        [id, body, a.id],
      );
    return { image_url: "/api/media/" + id };
  }
  async get(id: string) {
    if (
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)
    )
      throw new NotFoundException();
    const m = (
      await this.db.query("SELECT body,mime FROM media WHERE id=$1", [id])
    )[0];
    if (!m) throw new NotFoundException();
    return m;
  }
}

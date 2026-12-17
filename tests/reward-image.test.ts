import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { rewards } from "@/server/db/schema";
import { REWARD_IMAGE_MAX_BYTES, validateRewardImage } from "@/server/domain/reward-image";
import { createReward, setRewardImage } from "@/server/services/management";
import { createMerchant, setupTestDb } from "./helpers";

describe("validateRewardImage", () => {
  it("acepta jpeg, png y webp dentro del límite", () => {
    expect(validateRewardImage({ type: "image/jpeg", size: 1000 })).toBe("jpg");
    expect(validateRewardImage({ type: "image/png", size: REWARD_IMAGE_MAX_BYTES })).toBe("png");
    expect(validateRewardImage({ type: "image/webp", size: 1 })).toBe("webp");
  });

  it("rechaza otros tipos y archivos grandes", () => {
    expect(() => validateRewardImage({ type: "application/pdf", size: 10 })).toThrowError(/JPG, PNG o WebP/);
    expect(() => validateRewardImage({ type: "image/gif", size: 10 })).toThrowError();
    expect(() => validateRewardImage({ type: "image/png", size: REWARD_IMAGE_MAX_BYTES + 1 })).toThrowError(/4 MB/);
  });
});

describe("foto de la recompensa", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await setupTestDb());
  });
  afterAll(async () => close());

  it("se guarda al crear, se cambia y se quita; devuelve la ruta anterior", async () => {
    const m = await createMerchant(db);
    const first = `recompensas/${m.merchant.id}/a.jpg`;
    const reward = await createReward(db, m.owner, { merchantId: m.merchant.id, name: "Postre", pointsCost: 30, imagePath: first });
    expect(reward.imagePath).toBe(first);

    const second = `recompensas/${m.merchant.id}/b.png`;
    expect((await setRewardImage(db, m.owner, { rewardId: reward.id, imagePath: second })).previousPath).toBe(first);
    expect((await setRewardImage(db, m.owner, { rewardId: reward.id, imagePath: null })).previousPath).toBe(second);
    const [row] = await db.select().from(rewards).where(eq(rewards.id, reward.id));
    expect(row.imagePath).toBeNull();
  });

  it("solo el dueño del comercio puede cambiarla y la ruta debe ser del comercio", async () => {
    const m = await createMerchant(db);
    const other = await createMerchant(db);
    await expect(
      setRewardImage(db, m.employeeA, { rewardId: m.reward.id, imagePath: `recompensas/${m.merchant.id}/x.jpg` }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      setRewardImage(db, other.owner, { rewardId: m.reward.id, imagePath: `recompensas/${other.merchant.id}/x.jpg` }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      setRewardImage(db, m.owner, { rewardId: m.reward.id, imagePath: `recompensas/${other.merchant.id}/x.jpg` }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });
});

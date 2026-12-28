import { Injectable } from "@nestjs/common";
import { Database } from "./db";
import { Actor } from "./access.service";
import { amount, integer, fail, text, round } from "./validation";
@Injectable()
export class ReportService {
  constructor(private db: Database) {}
  async settings() {
    return Object.fromEntries(
      (await this.db.query("SELECT * FROM setting")).map((r) => [
        r.key,
        r.value,
      ]),
    );
  }
  async saveSettings(a: Actor, d: any) {
    const delivery = d.delivery,
      baseline = d.baseline;
    amount(delivery.skopje, "достава Скопје");
    amount(delivery.other, "достава други места");
    integer(delivery.days, "рок", 1, 30);
    amount(baseline.aov, "почетен AOV");
    if (
      typeof baseline.incidentShare !== "number" ||
      baseline.incidentShare < 0 ||
      baseline.incidentShare > 1
    )
      fail("Уделот е број од 0 до 1.");
    if (
      typeof baseline.verified !== "boolean" ||
      (baseline.verified && (!baseline.month || !baseline.aov))
    )
      fail("Потврдената почетна евиденција бара месец и позитивен AOV.");
    if (baseline.month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(baseline.month))
      fail("Невалиден почетен месец.");
    if (
      baseline.launchDate &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(baseline.launchDate) ||
        !Number.isFinite(Date.parse(baseline.launchDate + "T00:00:00Z")) ||
        new Date(baseline.launchDate + "T00:00:00Z")
          .toISOString()
          .slice(0, 10) !== baseline.launchDate)
    )
      fail("Невалиден датум на пуштање.");
    return this.db.tx(async (c) => {
      for (const [key, value] of Object.entries(d))
        if (["delivery", "baseline"].includes(key))
          await c.query(
            "INSERT INTO setting VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2",
            [key, JSON.stringify(value)],
          );
      await c.query(
        "INSERT INTO audit(actor_id,action,detail) VALUES($1,'SETTINGS',$2)",
        [a.id, JSON.stringify(d)],
      );
      return { ok: true };
    });
  }
  async report(kind: string, from?: string, to?: string) {
    const start = from || "2000-01-01",
      end = to || "2100-01-01";
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
      start > end
    )
      fail("Невалиден период.");
    const params = [start, end],
      within =
        "o.created_at >= $1::date AND o.created_at < $2::date+interval '1 day'";
    let data: any[] = [];
    let summary: any = {};
    const settings = await this.settings();
    if (kind === "goals") return this.goals(settings);
    if (kind === "stock") {
      data = await this.db.query(
        "SELECT v.id,v.sku,p.name,i.on_hand,i.reserved,i.damaged,i.on_hand-i.reserved-i.damaged AS available FROM inventory i JOIN variant v ON v.id=i.variant_id JOIN product p ON p.id=v.product_id ORDER BY available,v.sku",
      );
      summary = {
        lowStock: data.filter((i) => i.available < 3).length,
        scope: "Тековна состојба, независно од периодот",
      };
    } else if (kind === "sales") {
      data = await this.db.query(
        `SELECT o.id,o.created_at,o.status,o.delivery_fee,o.total,COALESCE(sum((oi.qty-oi.returned_qty)*oi.unit_price),0) AS retained_products FROM shop_order o JOIN order_item oi ON oi.order_id=o.id WHERE ${within} GROUP BY o.id ORDER BY o.id`,
        params,
      );
      const valid = data.filter((i) => i.status !== "CANCELED"),
        net = round(valid.reduce((n, i) => n + Number(i.retained_products), 0)),
        aov = valid.length ? round(net / valid.length) : null;
      summary = {
        orders: data.length,
        nonCanceled: valid.length,
        canceled: data.filter((i) => i.status === "CANCELED").length,
        retainedProducts: net,
        aov,
        baselineAov: settings.baseline?.verified ? settings.baseline.aov : null,
        growthPercent:
          aov !== null && settings.baseline?.verified && settings.baseline?.aov
            ? round((aov / settings.baseline.aov - 1) * 100)
            : null,
        targetGrowthPercent: 10,
        definition:
          "Задржана вредност на производи / неоткажани нарачки во кохортата; без достава.",
      };
    } else if (kind === "orders") {
      data = await this.db.query(
        `SELECT o.id,o.created_at,o.status,o.total,s.status AS shipment_status,s.tracking_no,s.eta,s.closed,p.status AS payment_status,round(extract(epoch FROM (now()-o.created_at))/86400,2) AS age_days FROM shop_order o JOIN shipment s ON s.order_id=o.id JOIN payment p ON p.order_id=o.id WHERE ${within} ORDER BY o.id`,
        params,
      );
      summary = { count: data.length };
    } else if (kind === "payments") {
      data = await this.db.query(
        `SELECT o.id,p.due,p.reported,p.received,p.refunded,p.status,p.proof_ref,p.due-(p.received-p.refunded) AS outstanding FROM shop_order o JOIN payment p ON p.order_id=o.id WHERE ${within} ORDER BY o.id`,
        params,
      );
      summary = {
        due: round(data.reduce((n, i) => n + i.due, 0)),
        reported: round(data.reduce((n, i) => n + i.reported, 0)),
        received: round(data.reduce((n, i) => n + i.received, 0)),
        refunded: round(data.reduce((n, i) => n + i.refunded, 0)),
        definition:
          "Пријавен откуп и примен прилив се одделни. Негативна разлика значи обврска за поврат.",
      };
    } else if (kind === "delivery") {
      data = await this.db.query(
        `SELECT o.id,s.status,COALESCE(s.initial_eta,s.eta) AS eta,CASE WHEN s.initial_eta IS NULL THEN 'последен историски рок' ELSE 'првично најавен рок' END AS eta_basis,s.tracking_no,s.closed,min(e.at) FILTER(WHERE e.status='DELIVERED' AND e.event_time_known) AS delivered_at,extract(epoch FROM(min(e.at) FILTER(WHERE e.status='DELIVERED' AND e.event_time_known)-o.created_at))/86400 AS delivery_days,count(*) FILTER(WHERE e.status='DELIVERY_FAILED') AS failed_attempts FROM shop_order o JOIN shipment s ON s.order_id=o.id LEFT JOIN shipment_event e ON e.shipment_id=s.id WHERE ${within} GROUP BY o.id,s.id ORDER BY o.id`,
        params,
      );
      const delivered = data.filter((i) => i.delivered_at),
        withEta = delivered.filter((i) => i.eta);
      summary = {
        delivered: delivered.length,
        onTimeShare: withEta.length
          ? withEta.filter(
              (i) =>
                new Date(i.delivered_at).toISOString().slice(0, 10) <= i.eta,
            ).length / withEta.length
          : null,
        averageDays: delivered.length
          ? round(
              delivered.reduce((n, i) => n + Number(i.delivery_days), 0) /
                delivered.length,
            )
          : null,
      };
    } else if (kind === "recommendations") {
      data = await this.db.query(
        `SELECT r.base_id,r.related_id,r.priority,r.active,count(e.id) FILTER(WHERE e.kind='SHOWN') AS shown,count(e.id) FILTER(WHERE e.kind='ACCEPTED') AS accepted,count(e.id) FILTER(WHERE e.kind='SKIPPED') AS skipped,(SELECT COALESCE(sum(oi.qty-oi.returned_qty),0) FROM order_item oi JOIN shop_order o ON o.id=oi.order_id WHERE oi.variant_id=r.related_id AND oi.recommendation_base=r.base_id AND o.status<>'CANCELED' AND ${within}) AS confirmed_units,(SELECT COALESCE(sum((oi.qty-oi.returned_qty)*oi.unit_price),0) FROM order_item oi JOIN shop_order o ON o.id=oi.order_id WHERE oi.variant_id=r.related_id AND oi.recommendation_base=r.base_id AND o.status<>'CANCELED' AND ${within}) AS retained_revenue FROM recommendation_rule r LEFT JOIN recommendation_event e ON e.base_id=r.base_id AND e.related_id=r.related_id AND e.at >= $1::date AND e.at < $2::date+interval '1 day' GROUP BY r.base_id,r.related_id ORDER BY r.priority`,
        params,
      );
      data = data.map((r) => ({
        ...r,
        acceptanceRate: Number(r.shown)
          ? Number(r.accepted) / Number(r.shown)
          : null,
      }));
      summary = {
        definition:
          "Настани, не единствени посетители. Приходот е од потврдени ставки, коригиран за откажувања и враќања.",
      };
    } else if (kind === "incidents") {
      data = await this.db.query(
        `SELECT o.id,o.created_at,count(i.id) FILTER(WHERE i.confirmed) AS confirmed_incidents,string_agg(i.reason,'; ') FILTER(WHERE i.confirmed) AS reasons FROM shop_order o LEFT JOIN incident i ON i.order_id=o.id WHERE ${within} GROUP BY o.id ORDER BY o.id`,
        params,
      );
      const affected = data.filter(
          (i) => Number(i.confirmed_incidents) > 0,
        ).length,
        share = data.length ? affected / data.length : null;
      summary = {
        orders: data.length,
        affected,
        share,
        baselineShare: settings.baseline?.verified
          ? settings.baseline.incidentShare
          : null,
        reductionPercent:
          share !== null &&
          settings.baseline?.verified &&
          settings.baseline?.incidentShare
            ? round((1 - share / settings.baseline.incidentShare) * 100)
            : null,
        targetReductionPercent: 70,
      };
    } else fail("Непознат извештај.");
    return {
      kind,
      from: start,
      to: end,
      generatedAt: new Date().toISOString(),
      baseline: settings.baseline,
      summary,
      rows: data,
    };
  }
  async goals(settings: any) {
    const b = settings.baseline || {},
      data: any[] = [];
    let until = null;
    if (b.verified && b.launchDate) {
      const launch = new Date(b.launchDate + "T00:00:00Z");
      if (!Number.isFinite(launch.getTime()))
        fail("Невалиден датум на пуштање.");
      for (let i = 0; i < 6; i++) {
        const shift = (n: number) => {
          const y = launch.getUTCFullYear(),
            m = launch.getUTCMonth() + n,
            last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
          return new Date(Date.UTC(y, m, Math.min(launch.getUTCDate(), last)));
        };
        const begin = shift(i),
          end = shift(i + 1);
        until = end.toISOString().slice(0, 10);
        const orders = await this.db.query(
          "SELECT o.id,o.status,COALESCE(sum((oi.qty-oi.returned_qty)*oi.unit_price),0) AS products,EXISTS(SELECT 1 FROM incident x WHERE x.order_id=o.id AND x.confirmed) AS incident FROM shop_order o JOIN order_item oi ON oi.order_id=o.id WHERE o.created_at >=$1 AND o.created_at<$2 GROUP BY o.id",
          [begin, end],
        );
        const valid = orders.filter((o) => o.status !== "CANCELED"),
          aov = valid.length
            ? round(valid.reduce((n, o) => n + o.products, 0) / valid.length)
            : null,
          share = orders.length
            ? orders.filter((o) => o.incident).length / orders.length
            : null;
        const delivery = await this.db.query(
          "SELECT s.initial_eta,min(e.at) FILTER(WHERE e.status='DELIVERED' AND e.event_time_known) AS delivered_at FROM shop_order o JOIN shipment s ON s.order_id=o.id LEFT JOIN shipment_event e ON e.shipment_id=s.id WHERE o.created_at >=$1 AND o.created_at<$2 GROUP BY s.id",
          [begin, end],
        );
        const timed = delivery.filter((x) => x.delivered_at && x.initial_eta);
        data.push({
          month: i + 1,
          from: begin.toISOString().slice(0, 10),
          to: new Date(end.getTime() - 86400000).toISOString().slice(0, 10),
          orders: orders.length,
          aov,
          growthPercent:
            aov !== null && b.aov ? round((aov / b.aov - 1) * 100) : null,
          incidentShare: share,
          reductionPercent:
            share !== null && b.incidentShare
              ? round((1 - share / b.incidentShare) * 100)
              : null,
          onTimeShare: timed.length
            ? timed.filter(
                (x) =>
                  new Date(x.delivered_at).toISOString().slice(0, 10) <=
                  x.initial_eta,
              ).length / timed.length
            : null,
        });
      }
    }
    return {
      kind: "goals",
      from: b.launchDate || null,
      to: until
        ? new Date(Date.parse(until + "T00:00:00Z") - 86400000)
            .toISOString()
            .slice(0, 10)
        : null,
      generatedAt: new Date().toISOString(),
      baseline: b,
      summary: {
        baselineMonth: b.month || null,
        launchDate: b.launchDate || null,
        targetAov: b.verified && b.aov ? round(b.aov * 1.1) : null,
        targetIncidentShare: b.verified ? b.incidentShare * 0.3 : null,
        definition: data.length
          ? "Шест месечни кохорти по пуштањето; без податоци нема измислен резултат."
          : "Внесете проверена почетна евиденција и датум на пуштање во Поставки.",
      },
      rows: data,
    };
  }
  csv(report: any) {
    const quote = (x: any) =>
      '"' +
      String(x ?? "")
        .replace(/^[=+@-]/, "'$&")
        .replace(/"/g, '""') +
      '"';
    const data = [
      ["report", report.kind],
      ["from", report.from],
      ["to", report.to],
      ["generatedAt", report.generatedAt],
      ...Object.entries(report.summary),
      [],
      Object.keys(report.rows[0] || {}),
      ...report.rows.map((r: any) => Object.values(r)),
    ];
    return "\uFEFF" + data.map((r) => r.map(quote).join(",")).join("\r\n");
  }
}

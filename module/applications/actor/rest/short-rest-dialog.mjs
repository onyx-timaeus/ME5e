import BaseRestDialog from "./base-rest-dialog.mjs";

const { BooleanField } = foundry.data.fields;

/**
 * Dialog for configuring a short rest.
 */
export default class ShortRestDialog extends BaseRestDialog {
  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["short-rest"],
    actions: {
      rollHitDie: ShortRestDialog.#rollHitDie,
      rollSelectedHitDice: ShortRestDialog.#rollSelectedHitDice // ME5e
    },
    window: {
      title: "DND5E.REST.Short.Label"
    }
  };

  /* -------------------------------------------- */

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    content: {
      template: "systems/me5e/templates/actors/rest/short-rest.hbs"
    }
  };

  /* -------------------------------------------- */
  /*  Properties                                  */
  /* -------------------------------------------- */

  /**
   * Currently selected hit dice denomination.
   * @type {string}
   */
  #denom;

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.autoRoll = new BooleanField({
      label: game.i18n.localize("DND5E.REST.HitDice.AutoSpend.Label"),
      hint: game.i18n.localize("DND5E.REST.HitDice.AutoSpend.Hint")
    });

    if ( this.actor.system.isNPC ) {
      const hd = this.actor.system.attributes.hd;
      context.hitDice = {
        canRoll: hd.value > 0,
        denomination: `d${hd.denomination}`,
        options: [{
          value: `d${hd.denomination}`,
          label: `d${hd.denomination} (${game.i18n.format("DND5E.HITDICE.Available", { number: hd.value })})`
        }]
      };
    }

    else if ( foundry.utils.hasProperty(this.actor, "system.attributes.hd") ) {
      context.hitDice = {
        canRoll: this.actor.system.attributes.hd.value > 0,
        options: Object.entries(this.actor.system.attributes.hd.bySize).map(([value, number]) => ({
          value, label: `${value} (${game.i18n.format("DND5E.HITDICE.Available", { number })})`, number
        }))
      };
      context.denomination = (this.actor.system.attributes.hd.bySize[this.#denom] > 0)
        ? this.#denom : context.hitDice.options.find(o => o.number > 0)?.value;
      // ME5e: one checkbox per hit die, grouped by class; spent dice are disabled.
      context.hitDice.classes = this.actor.system.attributes.hd.classes.map(cls => {
        const { denomination, spent=0, max=0 } = cls.system.hd;
        return {
          id: cls.id, name: cls.name, denomination,
          dice: Array.fromRange(max).map(i => ({ index: i, spent: i < spent, name: `me5eHD.${cls.id}.${i}` }))
        };
      }).filter(c => c.dice.length);
    }

    else {
      if ( !context.fields.length ) {
        context.formSections.unshift({ legend: "DND5E.REST.Configuration", fields: context.fields });
      }
      context.fields.unshift({
        field: context.autoRoll,
        input: context.inputs.createCheckboxInput,
        name: "autoHD",
        value: context.config.autoHD
      });
    }

    return context;
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers                */
  /* -------------------------------------------- */

  /**
   * Handle rolling a hit die.
   * @this {ShortRestDialog}
   * @param {Event} event         Triggering click event.
   * @param {HTMLElement} target  Button that was clicked.
   */
  static async #rollSelectedHitDice(event, target) {
    // ME5e: roll every ticked hit die at once, one chat message for all of them.
    const picked = Array.from(this.form.querySelectorAll("input[data-me5e-hd]:checked:not(:disabled)"));
    if ( !picked.length ) {
      ui.notifications.warn(game.i18n.localize("ME5E.HitDice.None"));
      return;
    }
    const counts = picked.reduce((m, i) => m.set(i.dataset.me5eHd, (m.get(i.dataset.me5eHd) ?? 0) + 1), new Map());
    const rolls = [];
    for ( const [classId, count] of counts ) {
      const cls = this.actor.items.get(classId);
      for ( let n = 0; n < count; n++ ) {
        if ( !cls?.system.hd.value ) break;
        const r = await this.actor.rollHitDie({ denomination: cls.system.hd.denomination }, {}, { create: false });
        if ( r?.length ) rolls.push(...r);
      }
    }
    if ( rolls.length ) {
      const total = rolls.reduce((t, r) => t + r.total, 0);
      await ChatMessage.implementation.create({
        speaker: ChatMessage.implementation.getSpeaker({ actor: this.actor }),
        flavor: game.i18n.format("ME5E.HitDice.Flavor", { count: rolls.length, total }),
        rolls, "flags.dnd5e.roll": { type: "hitDie" }
      });
    }
    foundry.utils.mergeObject(this.config, new foundry.applications.ux.FormDataExtended(this.form).object);
    this.render();
  }

  /* -------------------------------------------- */

  static async #rollHitDie(event, target) {
    this.#denom = this.form.denom.value;
    await this.actor.rollHitDie({ denomination: this.#denom });
    foundry.utils.mergeObject(this.config, new foundry.applications.ux.FormDataExtended(this.form).object);
    this.render();
  }
}

// The one-line text field of Herdr, for the fake hosts of the panel tests. Put FAKE_INPUT after `element`.
// `type` is what the user types.
export const FAKE_INPUT = `
  export const Input = { new: (state) => element("input").state(state) };
  export const InputState = { new: () => {
    let text = "";
    const on = {}, quiet = { notify() {} }, state = {
      on(event, fn) { on[event] = fn; }, emit(event, cx) { on[event]?.({}, cx); }, value: () => text, set_value(value) { text = value; }, set_selected_range() {}, release() { state.released = true; },
      type(value, cx) { text = value; on.change?.({}, cx); }, focus() { on.focus?.({}, quiet); }, blur() { on.blur?.({}, quiet); },
    };
    return state;
  } };
`;

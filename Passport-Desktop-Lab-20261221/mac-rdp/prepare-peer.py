"""Instrument only a fresh, disposable FreeRDP 3.35.0 Sample build tree."""
from pathlib import Path

path = Path("freerdp-3.35.0/server/Sample/sfreerdp.c")
text = path.read_text()


def change(before, after):
    global text
    if text.count(before) != 1:
        raise RuntimeError(f"unexpected source layout at {before}")
    text = text.replace(before, after)


wild = "instance->Open(instance, nullptr, (UINT16)port)"
loopback = 'instance->Open(instance, "127.0.0.1", (UINT16)port)'
if wild in text:
    change(wild, loopback)
assert text.count(loopback) == 1 and wild not in text
change("FreeRDP_RdpSecurity, TRUE", "FreeRDP_RdpSecurity, FALSE")
change("context->activated = TRUE;\n\t// PACKET_COMPR_TYPE_8K;",
       'context->activated = TRUE;\n'
       '\tif (getenv("LAB_DROP")) return FALSE;\n'
       '\tif (getenv("LAB_NO_SCREEN")) return TRUE;\n'
       '\t// PACKET_COMPR_TYPE_8K;')
change("static BOOL tf_peer_keyboard_event(rdpInput* input, UINT16 flags, UINT8 code)\n{",
       "static BOOL tf_peer_keyboard_event(rdpInput* input, UINT16 flags, UINT8 code)\n{\n"
       '\tif (!(flags & KBD_FLAGS_RELEASE)) fprintf(stderr, "LAB_KEY\\n");')
signature = "static BOOL tf_peer_mouse_event(rdpInput* input, UINT16 flags, UINT16 x, UINT16 y)\n{"
change(signature, signature + '\n\tif ((flags & PTR_FLAGS_BUTTON1) && (flags & PTR_FLAGS_DOWN))\n'
       '\t\tfprintf(stderr, "LAB_CLICK\\n");')
change("client->Disconnect(client);",
       'if (freerdp_get_disconnect_ultimatum(client->context) == 3)\n'
       '\t\tfprintf(stderr, "LAB_USER_CLOSE\\n");\n'
       '\tclient->Disconnect(client);')
path.write_text(text)

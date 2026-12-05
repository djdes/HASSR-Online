# Prints the decoded text/html (or text/plain) body of an .eml file, or saves its attachments into a folder.
import email, os, sys
from email import policy
msg = email.message_from_binary_file(open(sys.argv[1], "rb"), policy=policy.default)
kind = sys.argv[2] if len(sys.argv) > 2 else "html"
if kind == "attachments":
    out = []
    for part in msg.iter_attachments():
        name = part.get_filename() or "attachment.bin"
        data = part.get_content()
        with open(os.path.join(sys.argv[3], "mail-" + os.path.basename(name)), "wb") as fh:
            fh.write(data if isinstance(data, bytes) else data.encode())
        out.append(f"{name} {part.get_content_type()} {len(data)}")
    print("; ".join(out) or "none")
else:
    part = msg.get_body(preferencelist=(kind,))
    print(part.get_content() if part else "")

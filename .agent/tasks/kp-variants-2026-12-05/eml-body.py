# Prints the decoded text/html (or text/plain) body of an .eml file.
import email, sys
from email import policy
msg = email.message_from_binary_file(open(sys.argv[1], "rb"), policy=policy.default)
kind = sys.argv[2] if len(sys.argv) > 2 else "html"
part = msg.get_body(preferencelist=(kind,))
print(part.get_content() if part else "")

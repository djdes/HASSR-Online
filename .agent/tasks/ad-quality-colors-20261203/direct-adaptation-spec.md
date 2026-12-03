# Frozen correction: adapt a complete post without a duplicate brief

- AC5: The Direct text-generation button accepts either a nonempty full post or a nonempty brief, matching the existing server fallback `brief: postText || brief`. It remains disabled with neither input, missing AI configuration, or an editor lock. Preserve image-generation requirements, server permissions, money and destination handling.

This corrects the shared-editor workflow introduced by the full-post feature; no new API action or UI copy is needed.

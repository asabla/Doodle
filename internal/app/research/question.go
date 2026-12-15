package research

// Progress belongs to a question revision. An explanation is separate from
// the words of the question and is optional, including on resolution.
type Progress struct {
	State  string
	Reason string
}

func (r *Record) startQuestion() {
	if r.Kind == Question {
		r.Progress = Progress{State: "open"}
	}
}

func (p Progress) valid() bool {
	switch p.State {
	case "deferred", "resolved", "reopened":
		return len(p.Reason) <= 4096 && (p.Reason == "" || validText(p.Reason))
	default:
		return false
	}
}

func (p Progress) allows(next string) bool {
	switch p.State {
	case "open", "reopened":
		return next == "deferred" || next == "resolved"
	case "deferred":
		return next == "reopened" || next == "resolved"
	case "resolved":
		return next == "reopened"
	default:
		return false
	}
}

'use client'

import { useState } from 'react'
import { Icon } from '@/components/ui/icons'

interface Question {
  q: string
  options: string[]
  answer: number
  why: string
}

const QUESTIONS: Question[] = [
  {
    q: 'You install a GitHub MCP server. What did you just add?',
    options: [
      'A smarter AI model',
      'A small program that lets your AI app talk to GitHub',
      'A new chat app',
    ],
    answer: 1,
    why: 'A server is an adapter for one thing. The model is exactly as smart as before; it can simply reach GitHub now.',
  },
  {
    q: 'Who decides when a tool gets used?',
    options: [
      'The model proposes it, and the app can ask you first',
      'The server runs tools whenever it likes',
      'You have to type the tool name yourself',
    ],
    answer: 0,
    why: 'Tools are model-controlled: the model picks one based on your question. The app sits in between and can put the decision in front of you.',
  },
  {
    q: 'A server you found has no listed author and has not been updated in two years. What is the risk?',
    options: [
      'None. MCP servers are sandboxed by the protocol',
      'It will only run slowly',
      'It is code that runs with your access, and nobody is fixing its bugs',
    ],
    answer: 2,
    why: 'The protocol is a way of talking, not a safety cage. A server can do whatever its code and your permissions allow, so who wrote it and whether it is maintained both matter.',
  },
  {
    q: 'Which of these connects by signing in on a web page, with nothing to install?',
    options: ['A local server', 'A remote server', 'Neither, every server needs Node.js'],
    answer: 1,
    why: 'Remote servers live at a URL, run on someone else’s computer and usually have you sign in. Local ones run as a program on your machine.',
  },
]

export default function KnowledgeCheck() {
  const [picked, setPicked] = useState<(number | null)[]>(() => QUESTIONS.map(() => null))

  const answered = picked.filter(p => p !== null).length
  const correct = picked.filter((p, i) => p === QUESTIONS[i].answer).length
  const finished = answered === QUESTIONS.length

  function choose(qi: number, oi: number) {
    setPicked(prev => (prev[qi] !== null ? prev : prev.map((p, i) => (i === qi ? oi : p))))
  }

  return (
    <div className="mt-8 max-w-[720px]">
      <ol className="m-0 p-0 list-none space-y-5">
        {QUESTIONS.map((question, qi) => {
          const choice = picked[qi]
          const done = choice !== null
          return (
            <li key={question.q} className="rounded-xl border border-border bg-bg p-4 md:p-5">
              <fieldset className="m-0 p-0 border-0 min-w-0">
                <legend className="p-0 text-[15px] font-semibold text-text-primary leading-snug">
                  <span className="font-mono text-xs text-accent mr-2 tabular-nums">{qi + 1}</span>
                  {question.q}
                </legend>
                <div className="mt-3 grid gap-2">
                  {question.options.map((option, oi) => {
                    const isAnswer = oi === question.answer
                    const isChoice = oi === choice
                    let look = 'border-border hover:border-accent hover:bg-accent-subtle cursor-pointer'
                    if (done && isAnswer) look = 'border-green bg-green/10'
                    else if (done && isChoice) look = 'border-red bg-red/10'
                    else if (done) look = 'border-border-muted opacity-60'
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => choose(qi, oi)}
                        disabled={done}
                        className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm text-text-primary ${look}`}
                      >
                        <span>{option}</span>
                        {done && isAnswer && (
                          <span className="text-green shrink-0">
                            <Icon name="check" size={15} />
                            <span className="sr-only"> Correct answer</span>
                          </span>
                        )}
                        {done && isChoice && !isAnswer && (
                          <span className="text-red shrink-0">
                            <Icon name="x" size={15} />
                            <span className="sr-only"> Your answer, not correct</span>
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
                <div aria-live="polite">
                  {done && (
                    <p className="lesson-pop m-0 mt-3 text-sm leading-relaxed text-text-muted">
                      <span className="font-semibold text-text-primary">
                        {choice === question.answer ? 'Right. ' : 'Not quite. '}
                      </span>
                      {question.why}
                    </p>
                  )}
                </div>
              </fieldset>
            </li>
          )
        })}
      </ol>

      <div
        aria-live="polite"
        className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm text-text-muted"
      >
        <span>
          {finished ? (
            <span className="text-text-primary font-medium">
              {correct} of {QUESTIONS.length}.{' '}
              {correct === QUESTIONS.length
                ? 'You have the whole picture.'
                : 'The explanations above cover what you missed.'}
            </span>
          ) : (
            `${answered} of ${QUESTIONS.length} answered`
          )}
        </span>
        {answered > 0 && (
          <button
            type="button"
            onClick={() => setPicked(QUESTIONS.map(() => null))}
            className="inline-flex items-center gap-1.5 text-text-muted hover:text-text-primary cursor-pointer"
          >
            <Icon name="rotate" size={13} />
            Start over
          </button>
        )}
      </div>
    </div>
  )
}
